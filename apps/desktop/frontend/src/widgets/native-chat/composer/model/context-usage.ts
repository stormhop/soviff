const units: [number, string][] = [[1e6, "M"], [1e3, "k"]];

export function shortTokens(count: number) {
  const value = Math.max(0, Math.round(count));
  for (const [size, suffix] of units) {
    const scaled = Math.round((value / size) * 10) / 10;
    if (scaled >= 1) return scaled + suffix;
  }
  return String(value);
}
