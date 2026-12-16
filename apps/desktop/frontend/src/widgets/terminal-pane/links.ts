import { isAbsoluteFilePath, isWindowsAbsolute, normalizeFilePath, portablePath } from "../../shared/lib/local-path";
import type { IDisposable, ILink, Terminal } from "@xterm/xterm";

export type ParsedFileLink = {
  raw: string;
  path: string;
  line?: number;
  column?: number;
  startIndex: number;
  endIndex: number;
};

// Matches file paths with optional :line[:col] or (line[,col]) suffixes:
// - Absolute paths: /foo/bar.ts:12:4
// - Home paths: ~/foo/bar.ts:12
// - Relative paths: ./src/a.tsx:10, ../pkg/b.go:5
// - Workspace-relative paths with at least one slash or known line suffix: apps/desktop/main.go:42, main.go:10
const FILE_LINK_RE =
  /(?:^|[\s([{"'`])((?:(?:[a-zA-Z]:[\\/]|\\\\)[^<>:"|\r\n?*]+?\.[a-zA-Z0-9_-]{1,12})|(?:~\/|\.{1,2}\/|\/)?(?:[\w@.-]+\/)+[\w@.-]+\.[A-Za-z0-9_-]{1,12}|(?:~\/|\.{1,2}\/|\/)?[\w@.-]+\.[A-Za-z0-9_-]{1,12}(?=:\d+|\(\d+))(?::(\d+)(?::(\d+))?|\((\d+)(?:,(\d+))?\))?(?=$|[\s)\]}"'`,;])/g;

const VERSION_ONLY_RE = /^v?\d+\.\d+(?:\.\d+)*$/i;

export function parseFileLinks(lineText: string): ParsedFileLink[] {
  const results: ParsedFileLink[] = [];
  FILE_LINK_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = FILE_LINK_RE.exec(lineText)) !== null) {
    const full = m[0];
    const path = m[1];
    if (!path || VERSION_ONLY_RE.test(path)) continue;

    // Leading delimiter (whitespace or bracket/quote) is not part of the link range.
    const pathOffsetInFull = full.indexOf(path);
    const startIndex = m.index + pathOffsetInFull;
    // Skip URLs like https://host/foo.js
    const prefix = lineText.slice(Math.max(0, startIndex - 8), startIndex);
    if (/:\/\/$/.test(prefix)) continue;

    const lineStr = m[2] ?? m[4];
    const colStr = m[3] ?? m[5];
    const raw = full.slice(pathOffsetInFull);
    results.push({
      raw,
      path,
      line: lineStr ? Number.parseInt(lineStr, 10) : undefined,
      column: colStr ? Number.parseInt(colStr, 10) : undefined,
      startIndex,
      endIndex: startIndex + raw.length,
    });
  }
  return results;
}

export function normalizePosixPath(path: string): string {
  return normalizeFilePath(path);
}

export function resolveTerminalFilePath(
  rawPath: string,
  workspaceRoot: string | undefined,
  cwd: string | undefined,
): string {
  const root = workspaceRoot ? normalizePosixPath(workspaceRoot) : "";
  if (isWindowsAbsolute(workspaceRoot || "") || isWindowsAbsolute(cwd || "")) {
    rawPath = rawPath.replaceAll("\\", "/");
    if (cwd) cwd = portablePath(cwd);
  }
  let resolved = rawPath;
  if (!isAbsoluteFilePath(rawPath) && !rawPath.startsWith("~/")) {
    const base = cwd || root;
    if (base) resolved = normalizePosixPath(base + "/" + rawPath);
  } else if (isAbsoluteFilePath(rawPath)) {
    resolved = normalizePosixPath(rawPath);
  }
  const prefix = root.endsWith("/") ? root : root + "/";
  if (root && (isWindowsAbsolute(root) || root.startsWith("//")
    ? resolved.toLowerCase().startsWith(prefix.toLowerCase())
    : resolved.startsWith(prefix))) {
    return resolved.slice(prefix.length);
  }
  return resolved;
}

export function registerTerminalFileLinks(
  term: Terminal,
  opts: {
    getWorkspaceRoot: () => string | undefined;
    getCwd: () => string | undefined;
    onOpenFile: (path: string, line?: number, column?: number) => void;
    onHover?: (text: string | null) => void;
  },
): IDisposable {
  return term.registerLinkProvider({
    provideLinks(lineNumber, callback) {
      const lineText =
        term.buffer.active.getLine(lineNumber - 1)?.translateToString(true) || "";
      const parsed = parseFileLinks(lineText);
      const links: ILink[] = parsed.map((item) => {
        const resolved = resolveTerminalFilePath(
          item.path,
          opts.getWorkspaceRoot(),
          opts.getCwd(),
        );
        return {
          text: item.raw,
          range: {
            start: { x: item.startIndex + 1, y: lineNumber },
            end: { x: item.endIndex, y: lineNumber },
          },
          activate(_event) {
            opts.onOpenFile(resolved, item.line, item.column);
          },
          hover() {
            const loc = item.line ? `${resolved}:${item.line}` : resolved;
            opts.onHover?.(loc);
          },
          leave() {
            opts.onHover?.(null);
          },
        };
      });
      callback(links);
    },
  });
}
