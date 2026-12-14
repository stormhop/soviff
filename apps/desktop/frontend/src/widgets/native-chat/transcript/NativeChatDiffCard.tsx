import { useMemo, useState } from "react";
import { ArrowUpRight, Check, ChevronRight, Copy, FileMinus2, FilePen, FilePlus2 } from "lucide-react";
import { msg } from "../../../shared/i18n/use-translate";
import { copyText } from "../../../shared/lib/clipboard";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import { useHighlightedLines } from "../../../shared/highlight/client";
import { detectLanguageFromPath } from "../../../shared/highlight/languages";
import { renderHighlightTokens } from "../../../shared/highlight/render";
import type { HighlightLine } from "../../../shared/highlight/types";
import { AnimatedHeight } from "../../../shared/ui/AnimatedHeight";
import { DiffStat } from "../../../shared/ui/DiffStat";
import { Hint } from "../../../shared/ui/Hint";
import { VirtualizedList } from "../../../shared/ui/virtualized-list";
import { editBaseName, editGutterChars, editLineNumber, parseEditDiff, type EditLine } from "./lib/edit-diff";
import { toolLineVerb, type ToolEntry } from "./lib/tool-run-model";

function VerbIcon({ kind }: { kind?: string }) {
  const className = "size-3.5 shrink-0 text-chat-foreground-faint";
  if (kind === "add") return <FilePlus2 className={className} />;
  if (kind === "delete") return <FileMinus2 className={className} />;
  return <FilePen className={className} />;
}

function DiffRow({ line, gutter, tokens }: { line: EditLine; gutter: number; tokens?: HighlightLine }) {
  if (line.kind === "gap") {
    return (
      <div
        role="separator"
        aria-label={msg("Lines not shown")}
        className="select-none border-y border-chat-code-border bg-chat-code-surface py-0.5 text-center text-[var(--tertiary-foreground)]"
      >
        ⋯
      </div>
    );
  }
  return (
    <div className="flex items-start px-2.5" data-native-chat-diff-line={line.kind}>
      {gutter > 0 ? (
        <span
          aria-hidden
          className="shrink-0 select-none pr-2 text-right tabular-nums text-chat-foreground-faint"
          style={{ minWidth: `calc(${gutter}ch + 0.5rem)` }}
        >
          {editLineNumber(line) ?? ""}
        </span>
      ) : null}
      <span className="chat-patch-sign">{line.kind === "add" ? "+" : line.kind === "del" ? "−" : ""}</span>
      <span className="min-w-0 whitespace-pre-wrap break-words">{renderHighlightTokens(tokens, line.text)}</span>
    </div>
  );
}

const lineKey = (_: EditLine, index: number) => String(index);

function PatchRows({ lines, gutter, tokens }: { lines: EditLine[]; gutter: number; tokens?: HighlightLine[] | null }) {
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const render = (line: EditLine, index: number) => (
    <DiffRow key={index} line={line} gutter={gutter} tokens={tokens?.[index]} />
  );
  if (lines.length <= 120) return <>{lines.map(render)}</>;
  return (
    <div ref={setContainer}>
      <VirtualizedList
        rows={lines}
        getRowKey={lineKey}
        renderRow={render}
        estimateRowHeightPx={20}
        scrollElement={container?.parentElement ?? null}
      />
    </div>
  );
}

function PatchBody({ path, lines, gutter }: { path: string; lines: EditLine[]; gutter: number }) {
  const code = useMemo(() => {
    if (lines.length > 300 || lines.some((line) => line.kind !== "gap" && line.text.length > 1200)) return "";
    const text = lines.map((line) => line.kind === "gap" ? "" : line.text).join("\n");
    return text.length <= 32768 ? text : "";
  }, [lines]);
  const tokens = useHighlightedLines(code, detectLanguageFromPath(path));
  return (
    <div data-native-chat-code-content tabIndex={0}
      className="chat-patch-body scrollbar-sleek max-h-72 overflow-auto font-mono focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
      <PatchRows lines={lines} gutter={gutter} tokens={tokens} />
    </div>
  );
}

export function NativeChatDiffLines({ diff }: { diff: string }) {
  const lines = useMemo(() => parseEditDiff(diff), [diff]);
  const gutter = useMemo(() => editGutterChars(lines), [lines]);
  return <PatchRows lines={lines} gutter={gutter} />;
}

function CopyDiffButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const label = copied ? msg("Copied") : msg("Copy diff");
  async function copy() {
    try {
      await copyText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch (error) {
      useWorkspaceStore.getState().setToast(String(error));
    }
  }
  return (
    <Hint label={label}>
      <button type="button" aria-label={label} className="chat-patch-copy" onClick={() => void copy()}>
        {copied ? <Check className="size-3.5 text-status-success" /> : <Copy className="size-3.5" />}
      </button>
    </Hint>
  );
}

export function NativeChatDiffCard({
  item,
  forceOpen = false,
  openLabel,
  onOpenPath,
  onToggle,
  open: controlled,
}: {
  item: ToolEntry;
  forceOpen?: boolean;
  openLabel: string;
  onOpenPath?: () => void;
  open?: boolean;
  onToggle?: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [mounted, setMounted] = useState(false);
  const open = forceOpen || (controlled ?? expanded);
  const diff = item.diff || "";
  const visibleDiff = open || mounted ? diff : "";
  const lines = useMemo(() => visibleDiff ? parseEditDiff(visibleDiff) : [], [visibleDiff]);
  const gutter = useMemo(() => editGutterChars(lines), [lines]);
  const hasBody = !!diff;
  const path = item.path || item.arg;
  const openable = Boolean(onOpenPath) && item.changeKind !== "delete";

  const name = editBaseName(path);
  return (
    <div className="chat-patch" data-native-chat-diff-card={path}>
      <div className="chat-patch-bar flex min-w-0 items-center gap-2 text-[var(--workspace-sub)]">
        <Hint label={path}>
          <button
            type="button"
            onClick={() => {
              if (!hasBody) return;
              setMounted(true);
              if (onToggle) onToggle();
              else setExpanded(!expanded);
            }}
            aria-expanded={hasBody ? open : undefined}
            disabled={!hasBody}
            className="chat-patch-trigger flex min-h-6.5 min-w-0 flex-1 items-center gap-2 rounded-md text-left text-sm"
          >
            <span aria-hidden className="flex size-4 shrink-0 items-center justify-center">
              <VerbIcon kind={item.changeKind} />
            </span>
            <span className="shrink-0">{toolLineVerb(item)}</span>
            <span className="sr-only">{path.slice(0, -name.length)}</span>
            <span className="min-w-0 truncate text-chat-foreground">{name}</span>
            <DiffStat added={item.added || 0} deleted={item.deleted || 0} hideZero />
            {hasBody && <ChevronRight aria-hidden className={open ? "rotate-90" : undefined} />}
          </button>
        </Hint>
        <div className="chat-patch-actions ml-auto flex items-center gap-1">
          {hasBody && <CopyDiffButton text={diff} />}
          {openable && (
            <Hint label={openLabel}>
              <button type="button" aria-label={openLabel} onClick={onOpenPath}>
                <ArrowUpRight />
              </button>
            </Hint>
          )}
        </div>
      </div>
      {hasBody && (
        <AnimatedHeight open={open}>
          {open || mounted ? <PatchBody path={path} lines={lines} gutter={gutter} /> : null}
        </AnimatedHeight>
      )}
    </div>
  );
}
