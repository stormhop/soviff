import { api } from "../../shared/api/client";
import { searchFiles } from "./search";
let paths: string[] = [],
  ignored: string[] = [];
function replaceScope(
  existing: string[],
  incoming: string[],
  dir: string,
  limit: number,
) {
  return dir === "."
    ? incoming
    : [
        ...existing.filter(
          (path) => path !== dir && !path.startsWith(dir + "/"),
        ),
        ...incoming,
      ].slice(0, limit);
}
let workspaceId = "";
let request: { id: number; query: string; recent: string[] } | undefined;
let loaded = false,
  busy = false,
  error = "";
const pending = new Set<string>();
let timer: ReturnType<typeof setTimeout>;
function publish() {
  if (!request || (!loaded && !error)) return;
  const { id, query, recent } = request;
  const matches = searchFiles(paths, query, recent);
  const rest =
    matches.length === 100
      ? []
      : searchFiles(ignored, query, recent).slice(0, 100 - matches.length);
  self.postMessage({ id, query, matches, ignored: rest, error, truncated: paths.length >= 200000 || ignored.length >= 50000 });
}
async function refresh() {
  if (busy || !pending.size) return;
  busy = true;
  const changes = [...pending];
  pending.clear();
  let dir = changes[0];
  if (changes.some((p) => p === "." || p.endsWith(".gitignore"))) dir = ".";
  else
    while (
      dir !== "." &&
      !changes.every((p) => p === dir || p.startsWith(dir + "/"))
    )
      dir = dir.includes("/") ? dir.slice(0, dir.lastIndexOf("/")) : ".";
  try {
    const files = await api<string[]>("fs/index", { workspaceId, dir });
    paths = replaceScope(paths, files, dir, 200000);
    loaded = true;
    error = "";
    publish();
    const hidden = await api<string[]>("fs/index", {
      workspaceId,
      dir,
      action: "ignored",
    });
    ignored = replaceScope(ignored, hidden, dir, 50000);
    publish();
  } catch (e) {
    error = String(e);
    publish();
  } finally {
    busy = false;
    if (pending.size) void refresh();
  }
}
self.onmessage = ({ data }) => {
  if (data.workspaceId) {
    workspaceId = data.workspaceId;
    pending.add(".");
    void refresh();
  } else if (data.changes) {
    for (const path of data.changes) pending.add(path);
    clearTimeout(timer);
    timer = setTimeout(refresh, 150);
  } else {
    request = data;
    publish();
  }
};
