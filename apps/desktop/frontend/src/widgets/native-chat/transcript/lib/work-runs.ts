import type { ToolEntry } from "./tool-run-model";

export type ThoughtRef = { id: string; durationMs?: number };

export type ToolRunAsides = {
  before: Record<string, ThoughtRef[]>;
  after: ThoughtRef[];
};

type ThinkingBlock = {
  kind: "thinking";
  id: string;
  durationMs?: number;
  streaming?: boolean;
  hasText: boolean;
};

type ToolsBlock = { kind: "tools"; items: ToolEntry[]; asides?: ToolRunAsides };

function isThinking(block: { kind: string }): block is ThinkingBlock {
  return block.kind === "thinking";
}

function isTools(block: { kind: string }): block is ToolsBlock {
  return block.kind === "tools";
}

export function groupWorkRuns<B extends { kind: string }>(blocks: readonly B[]): B[] {
  const out: B[] = [];
  let span: B[] = [];
  const flush = () => {
    if (span.length < 2 || !span.some(isTools)) {
      out.push(...span);
      span = [];
      return;
    }
    const items: ToolEntry[] = [];
    const before: Record<string, ThoughtRef[]> = {};
    let waiting: ThoughtRef[] = [];
    for (const block of span) {
      if (isThinking(block)) {
        waiting.push({ id: block.id, durationMs: block.durationMs });
        continue;
      }
      if (!isTools(block)) continue;
      for (const item of block.items) {
        const prior = block.asides?.before[item.id];
        if (prior) waiting.push(...prior);
        if (waiting.length) {
          before[item.id] = waiting;
          waiting = [];
        }
        items.push(item);
      }
      if (block.asides?.after.length) waiting.push(...block.asides.after);
    }
    const run: ToolsBlock = { kind: "tools", items, asides: { before, after: waiting } };
    out.push(run as unknown as B);
    span = [];
  };
  for (const block of blocks) {
    if (isThinking(block) && !block.streaming) {
      if (block.hasText) span.push(block);
      continue;
    }
    if (isTools(block)) {
      span.push(block);
      continue;
    }
    flush();
    out.push(block);
  }
  flush();
  return out;
}
