export function fileQuery(input: string) {
  const match = input.match(/:(\d+)$/);
  return {
    text: (match ? input.slice(0, match.index) : input).trim().toLowerCase(),
    line: match ? Math.max(1, Number(match[1])) : undefined,
  };
}

function subsequence(text: string, query: string) {
  let score = 0,
    previous = -1;
  for (const char of query) {
    const at = text.indexOf(char, previous + 1);
    if (at < 0) return -Infinity;
    score +=
      1 +
      (at === 0 || "/-_. ".includes(text[at - 1]) ? 12 : 0) +
      (at === previous + 1 ? 8 : 0);
    previous = at;
  }
  return score - previous / (text.length + 1);
}

export function searchFiles(paths: string[], query: string, recent: string[]) {
  const text = fileQuery(query).text;
  if (!text) {
    if (!recent.length) return paths.slice(0, 100);
    const rank = new Set(recent);
    const present = new Set(paths.filter((path) => rank.has(path)));
    return [
      ...recent.filter((path) => present.has(path)),
      ...paths.slice(0, 100).filter((path) => !present.has(path)),
    ].slice(0, 100);
  }
  const found: { path: string; score: number }[] = [];
  const ranks = new Map(recent.map((p, i) => [p, 20 / (i + 1)]));
  for (const path of paths) {
    const lower = path.toLowerCase(),
      name = lower.slice(lower.lastIndexOf("/") + 1);
    const score =
      Math.max(subsequence(lower, text), subsequence(name, text) + 25) +
      (ranks.get(path) ?? 0);
    if (Number.isFinite(score)) found.push({ path, score });
  }
  return found
    .sort((a, b) => b.score - a.score)
    .slice(0, 100)
    .map((row) => row.path);
}
