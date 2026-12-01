export function compactDirPath(dir: string, maxChars = 34): string {
  if (!dir || dir === ".") return ".";
  if (dir.length <= maxChars) return dir;
  const parts = dir.split("/").filter(Boolean);
  if (parts.length <= 2) return dir;
  const first = parts[0];
  const tail: string[] = [parts[parts.length - 1]];
  for (let i = parts.length - 2; i >= 1; i--) {
    const candidate = `${first}/…/${[parts[i], ...tail].join("/")}`;
    if (candidate.length <= maxChars) {
      tail.unshift(parts[i]);
    } else {
      break;
    }
  }
  const withFirst = `${first}/…/${tail.join("/")}`;
  if (withFirst.length <= maxChars) return withFirst;
  return `…/${tail.join("/")}`;
}
