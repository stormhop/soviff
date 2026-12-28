export const chartWidth = 960;
export const chartHeight = 260;
const chartTop = 8;

type Point = { x: number; y: number };

export function axis(peak: number, smallestStep: number) {
  if (peak <= 0) return { max: 0, ticks: [0] };
  const raw = peak / 4;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(([1, 2, 5].find((size) => raw <= size * magnitude) ?? 10) * magnitude, smallestStep);
  const count = Math.ceil(peak / step - 1e-9);
  return { max: count * step, ticks: Array.from({ length: count + 1 }, (_, index) => index * step) };
}

export const heightOf = (value: number, max: number) =>
  max ? chartHeight - (value / max) * (chartHeight - chartTop) : chartHeight;

export function linePath(points: Point[]) {
  if (points.length < 2) return "";
  const slopes = points.slice(1).map((point, index) => (point.y - points[index].y) / (point.x - points[index].x));
  const tangents = points.map((_, index) => {
    const before = slopes[index - 1];
    const after = slopes[index];
    if (before === undefined) return after;
    if (after === undefined) return before;
    return before * after <= 0 ? 0 : (2 * before * after) / (before + after);
  });
  const at = (x: number, y: number) => x.toFixed(2) + "," + y.toFixed(2);
  return points.slice(1).reduce((path, to, index) => {
    const from = points[index];
    const third = (to.x - from.x) / 3;
    return path + ` C${at(from.x + third, from.y + tangents[index] * third)} ${at(to.x - third, to.y - tangents[index + 1] * third)} ${at(to.x, to.y)}`;
  }, "M" + at(points[0].x, points[0].y));
}
