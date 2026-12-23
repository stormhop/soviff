import { isAbsoluteFilePath } from "../../shared/lib/local-path";
import { msg } from "../../shared/i18n/use-translate";
import { useEffect, useRef, useState } from "react";
import { useRouterStore } from "../../shared/router/hash-router";
import { openSidebarTab } from "../right-sidebar/tabs";
import { PaletteSurface } from "../command-palette/ui/PaletteSurface";
import { useTabsStore } from "../../entities/workspace-layout/model/tabs-store";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { queryClient } from "../../shared/api/query-client";
import { fileQuery } from "./search";

function follows(path: string, text: string) {
  const target = path.toLowerCase();
  let from = 0;
  for (const letter of text.toLowerCase().replace(/\s+/g, "")) {
    from = target.indexOf(letter, from) + 1;
    if (!from) return false;
  }
  return true;
}

export function QuickOpen({
  workspace,
  active,
  open,
  close,
}: {
  workspace: string;
  active: boolean;
  open: boolean;
  close: () => void;
}) {
  const workspaceName = useWorkspacesStore(
    (s) => s.byId[workspace]?.displayName,
  );
  const tabs = useTabsStore(s => open ? s.tabsByWorktree[workspace] : undefined);
  const [query, change] = useState("");

  const [result, setResult] = useState<{
    query: string;
    matches: string[];
    ignored: string[];
    truncated: boolean;
  } | null>(null);
  const [error, setError] = useState("");
  const [warm, setWarm] = useState(false);
  useEffect(() => {
    if (open) {
      setWarm(true);
      return;
    }
    if (!warm) return;
    const timer = window.setTimeout(() => {
      setWarm(false);
      setResult(null);
      setError("");
    }, 60000);
    return () => window.clearTimeout(timer);
  }, [open, warm]);
  const start = warm || open;
  const worker = useRef<Worker | null>(null);
  const sequence = useRef(0);
  const wasActive = useRef(active);
  const recent = useRef<string[]>([]);
  useEffect(() => {
    if (!workspace || !start) return;
    const engine = new Worker(new URL("./files.worker.ts", import.meta.url), {
      type: "module",
    });
    worker.current = engine;
    try {
      recent.current = JSON.parse(
        localStorage.getItem("quick-open." + workspace) ?? "[]",
      );
    } catch {
      recent.current = [];
    }
    engine.onmessage = ({ data }) => {
      if (data.id === sequence.current) {
        setError(data.error);
        setResult(data);
      }
    };
    engine.postMessage({ workspaceId: workspace });
    function changed(e: Event) {
      const detail = (
        e as CustomEvent<{ workspaceId: string; paths: string[] }>
      ).detail;
      if (detail.workspaceId === workspace)
        engine.postMessage({ changes: detail.paths });
    }
    window.addEventListener("workspace-fs-changed", changed);
    return () => {
      worker.current = null;
      engine.terminate();
      window.removeEventListener("workspace-fs-changed", changed);
    };
  }, [workspace, start]);
  useEffect(() => {
    const engine = worker.current;
    if (!engine) return;
    if (!open && query) {
      change("");
      return;
    }
    const id = ++sequence.current;
    engine.postMessage({ query, id, recent: recent.current });
  }, [open, query, workspace, start]);
  useEffect(() => {
    if (active && !wasActive.current)
      worker.current?.postMessage({ changes: ["."] });
    wasActive.current = active;
  }, [active]);
  if (!open) return null;
  const { text, line } = fileQuery(query);
  const found = result?.query === query ? result : query && result?.query ? {
    ...result,
    matches: result.matches.filter((path) => follows(path, text)),
    ignored: result.ignored.filter((path) => follows(path, text)),
  } : null;
  const visibleFiles = queryClient.getQueryData<{ path: string; directory: boolean; ignored: boolean }[]>(["explorer", workspace, ""]);
  const paths = found ? [...found.matches, ...found.ignored] : query ? [] :
    [...new Set([
      ...(tabs ?? []).filter(tab =>
        tab.contentType === "editor" && !tab.location?.linkedFile && !isAbsoluteFilePath(tab.entityId),
      ).map(tab => tab.entityId),
      ...(visibleFiles ?? []).filter(file => !file.directory && !file.ignored).slice(0, 100).map(file => file.path),
    ])].slice(0, 100);
  const rows = paths.map(
    (path, i) => ({
      id: path,
      heading:
        i === 0
          ? [msg("Files"), workspaceName].filter(Boolean).join(" · ")
          : undefined,
      title: path.split("/").pop()!,
      detail: path.slice(0, Math.max(0, path.lastIndexOf("/"))),
      icon: "file" as const,
      hint: [
        line && msg("Line {{line}}", { line }),
        found && i >= found.matches.length && msg("Ignored"),
      ]
        .filter(Boolean)
        .join(" · "),
      run: async (split: boolean) => {
        await openSidebarTab(
          workspace,
          "editor",
          path,
          path.split("/").pop()!,
          false,
          split,
          { line },
          split,
        );
        recent.current = [
          path,
          ...recent.current.filter((p) => p !== path),
        ].slice(0, 80);
        localStorage.setItem(
          "quick-open." + workspace,
          JSON.stringify(recent.current),
        );
      },
    }),
  );
  return (
    <PaletteSurface
      kind="quick"
      title={msg("Go to file...")}
      query={query}
      matchText={text}
      change={change}
      close={close}
      rows={rows}
      pending={!found && !error}
      message={
        error ||
        (found?.truncated ? msg("File index limit reached. Some files may be missing.") :
          !rows.length ? result?.query === query ? msg("No matching files.") : found ? "" : msg("Loading files…") : "")
      }
    />
  );
}

export function useCurrentWorkspace() {
  return useRouterStore((s) =>
    s.route.screen === "workspaces" ? (s.route.workspaceId ?? "") : "",
  );
}
