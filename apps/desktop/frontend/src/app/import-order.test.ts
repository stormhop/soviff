import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

function codeBeforeImport(text: string): number {
  let code = 0;
  let depth = 0;
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (depth === 0 && /^import\s/.test(line)) {
      if (code) return code;
      if (/\{\s*$/.test(line)) depth = 1;
      continue;
    }
    if (depth) {
      if (/^\}\s*from\s/.test(line)) depth = 0;
      continue;
    }
    if (/^(const|let|var|function|class|async|[A-Za-z_$][\w$]*\()/.test(line)) code = i + 1;
  }
  return 0;
}

describe("module layout", () => {
  it("keeps every import above executable code so Vite dev can initialise CJS bindings", () => {
    const offenders = sources(root).flatMap(path => {
      const line = codeBeforeImport(readFileSync(path, "utf8"));
      return line ? [path.slice(root.length) + ":" + line] : [];
    });
    expect(offenders).toEqual([]);
  });
});
