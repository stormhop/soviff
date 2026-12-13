export type ChatRow = {
  key: string;
  kind: string;
  text: string;
  images?: number;
  sources?: string[];
  question?: boolean;
  createdAt?: string;
};

const ACTIVITY_ROWS = new Set(["thinking", "tools"]);

export function chatRowGap(previous: ChatRow | undefined, row: ChatRow) {
  if (!previous) return 0;
  if (previous.kind === "user" && row.kind === "turn-status") return 0;
  if (previous.kind === "turn-status") return ACTIVITY_ROWS.has(row.kind) ? 6 : 12;
  if (ACTIVITY_ROWS.has(previous.kind) && row.kind === "assistant") return 10;
  if (ACTIVITY_ROWS.has(row.kind) && ACTIVITY_ROWS.has(previous.kind)) return 6;
  if (ACTIVITY_ROWS.has(row.kind) && previous.kind === "assistant") return 8;
  return 20;
}

export function estimateChatRow(row: ChatRow, width: number) {
  if (row.kind === "thinking") return 24;
  if (row.kind === "turn-status") return 20;
  if (row.kind === "status" || row.kind === "turn") return 28;
  if (row.kind !== "user" && row.kind !== "assistant") return 44;
  const chars = Math.max(
    12,
    Math.floor((width * (row.kind === "user" ? 0.8 : 1)) / 8)
  );
  let lines = 0;
  for (const line of row.text.slice(0, 8000).split("\n"))
    lines += Math.max(1, Math.ceil(line.length / chars));
  return Math.min(
    1600,
    Math.max(
      24,
      lines * 22 + (row.kind === "user" ? 46 : 22) + (row.images ? 88 : 0)
    )
  );
}

export function searchChatRows(rows: ChatRow[], query: string) {
  const needle = query.trim().toLocaleLowerCase();
  return needle
    ? rows.flatMap((row, i) =>
        row.text.toLocaleLowerCase().includes(needle) ? [i] : []
      )
    : [];
}
