export type ChatRow = {
  key: string;
  kind: string;
  text: string;
  images?: number;
  sources?: string[];
  groupId?: string;
  preview?: boolean;
  question?: boolean;
  createdAt?: string;
};

const ACTIVITY_ROWS = new Set(["thinking", "tools"]);

export function chatRowGap(previous: ChatRow | undefined, row: ChatRow) {
  if (!previous) return 0;
  if (previous.kind === "turn-status" && ACTIVITY_ROWS.has(row.kind)) return 8;
  if (ACTIVITY_ROWS.has(row.kind) && ACTIVITY_ROWS.has(previous.kind)) return 6;
  if (ACTIVITY_ROWS.has(row.kind) && previous.kind === "assistant") return 8;
  return 16;
}

export function estimateChatRow(row: ChatRow, width: number, fontSize: number) {
  if (row.kind === "thinking") return 24;
  if (row.kind === "turn-status") return 24;
  if (row.kind === "status" || row.kind === "turn") return 28;
  if (row.kind !== "user" && row.kind !== "assistant") return 44;
  const scale = fontSize / 13;
  const chars = Math.max(
    12,
    Math.floor((width * (row.kind === "user" ? 0.8 : 1)) / (8 * scale))
  );
  let lines = 0;
  for (const line of row.text.slice(0, 8000).split("\n"))
    lines += line ? Math.ceil(line.length / chars) : 0.5;
  return Math.min(
    1600,
    Math.max(
      24,
      Math.round(lines * 20 * scale) + (row.kind === "user" ? 48 : 28) + (row.images ? 88 : 0)
    )
  );
}

export type ChatMatch = { id: string; count: number };

export function searchChatRows(rows: ChatRow[], query: string, hits: ChatMatch[], position: number) {
  if (!query) return { count: 0 };
  const counts = new Map(hits.map((hit) => [hit.id, hit.count]));
  const matches: { key: string; groupId?: string; start: number; count: number }[] = [];
  let count = 0;
  for (const row of rows) {
    const size = row.kind === "approval"
      ? row.text.toLowerCase().split(query.toLowerCase()).length - 1
      : row.sources
        ? row.sources.reduce((sum, id) => sum + (counts.get(id) ?? 0), 0)
        : counts.get(row.key) ?? 0;
    if (size > 0) {
      matches.push({ key: row.key, groupId: row.groupId, start: count, count: size });
      count += size;
    }
  }
  const index = count ? position % count : 0;
  const hit = matches.find((entry) => entry.start + entry.count > index);
  return {
    count,
    selected: hit && { key: hit.key, groupId: hit.groupId, occurrence: index - hit.start },
  };
}
