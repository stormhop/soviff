export function isWindowsAbsolute(path: string) {
  return /^(?:[a-z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+)/i.test(path);
}

export function isAbsoluteFilePath(path?: string) {
  return !!path && (path.startsWith("/") || isWindowsAbsolute(path));
}

export function portablePath(path: string) {
  if (/^\/[a-z]:\//i.test(path)) path = path.slice(1);
  return isWindowsAbsolute(path) ? path.replaceAll("\\", "/") : path;
}

export function normalizeFilePath(input: string) {
  const path = portablePath(input);
  const prefix = /^(?:[a-z]:\/|\/\/[^/]+\/[^/]+\/?|\/)/i.exec(path)?.[0] ?? "";
  const parts: string[] = [];
  for (const part of path.slice(prefix.length).split("/")) {
    if (!part || part === ".") continue;
    if (part !== "..") parts.push(part);
    else if (parts.length && parts.at(-1) !== "..") parts.pop();
    else if (!prefix) parts.push(part);
  }
  return prefix + parts.join("/");
}
