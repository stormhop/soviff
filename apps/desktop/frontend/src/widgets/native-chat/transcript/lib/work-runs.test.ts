import { describe, expect, it } from "vitest";
import type { ToolEntry } from "./tool-run-model";
import { groupWorkRuns } from "./work-runs";

function tool(id: string, status = "completed", exitCode?: number): ToolEntry {
  return { id, itemId: id, status, category: "unknown", rawKind: "command", command: id, arg: id, output: "", exitCode };
}

type Block =
  | { kind: "thinking"; id: string; durationMs?: number; streaming?: boolean; hasText: boolean }
  | { kind: "tools"; items: ToolEntry[] }
  | { kind: "assistant"; id: string }
  | { kind: "user"; id: string };

describe("groupWorkRuns", () => {
  it("folds finished thoughts and failed calls into one run between prose rows", () => {
    const blocks: Block[] = [
      { kind: "user", id: "u" },
      { kind: "thinking", id: "r1", durationMs: 1200, hasText: true },
      { kind: "tools", items: [tool("a"), tool("b", "failed", 2)] },
      { kind: "thinking", id: "r2", hasText: true },
      { kind: "tools", items: [tool("c")] },
      { kind: "thinking", id: "r3", hasText: true },
      { kind: "assistant", id: "m" },
    ];
    const grouped = groupWorkRuns(blocks);
    expect(grouped.map((block) => block.kind)).toEqual(["user", "tools", "assistant"]);
    const run = grouped[1] as unknown as { items: ToolEntry[]; asides: { before: Record<string, { id: string }[]>; after: { id: string }[] } };
    expect(run.items.map((item) => item.id)).toEqual(["a", "b", "c"]);
    expect(run.asides.before.a.map((t) => t.id)).toEqual(["r1"]);
    expect(run.asides.before.c.map((t) => t.id)).toEqual(["r2"]);
    expect(run.asides.after.map((t) => t.id)).toEqual(["r3"]);
  });

  it("drops textless thoughts without breaking a run", () => {
    const grouped = groupWorkRuns<Block>([
      { kind: "tools", items: [tool("a")] },
      { kind: "thinking", id: "empty", hasText: false },
      { kind: "tools", items: [tool("b")] },
    ]);
    expect(grouped).toHaveLength(1);
    expect((grouped[0] as { items: ToolEntry[] }).items.map((item) => item.id)).toEqual(["a", "b"]);
  });

  it("keeps a lone thought and a streaming thought as their own rows", () => {
    const lone = groupWorkRuns<Block>([
      { kind: "thinking", id: "r", hasText: true },
      { kind: "assistant", id: "m" },
    ]);
    expect(lone.map((block) => block.kind)).toEqual(["thinking", "assistant"]);
    const live = groupWorkRuns<Block>([
      { kind: "tools", items: [tool("a")] },
      { kind: "thinking", id: "live", streaming: true, hasText: true },
    ]);
    expect(live.map((block) => block.kind)).toEqual(["tools", "thinking"]);
  });
});
