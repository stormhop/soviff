export type ChatRow = {
  key: string;
  kind: string;
  text: string;
  images?: number;
  sources?: string[];
};

export function estimateChatRow(row: ChatRow, width: number) {
  if (row.kind === "thinking") return 24;
  if (row.kind === "status" || row.kind === "turn" || row.kind === "activity-summary") return 28;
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
      lines * 22 + (row.kind === "user" ? 32 : 0) + (row.images ? 88 : 0)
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
