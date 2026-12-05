import { currentLanguage } from "../../shared/i18n/language";
import { msg } from "../../shared/i18n/use-translate";
import { RefreshIcon, useRefresh } from "@/components/ui/refresh-icon";
import { SelectField } from "../../shared/ui/select";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { api } from "../../shared/api/client";
import { invalidateRepoQueries } from "../../shared/api/query-client";
import { openSidebarTab } from "./tabs";
import type { FileEntry } from "../../entities/diff/model/types";
import { fileDiffEntity } from "../diff/file-diff-entity";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "../../shared/ui/context-menu";
import { copyText } from "../../shared/lib/clipboard";
import { useThreadsStore } from "../../entities/session/model/threads-store";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import type {
  Thread,
  ThreadSnapshot,
} from "../../entities/session/model/types";
import { useWorkspaceStore } from "../../entities/ui-layout/model/ui-layout-store";

const pageSize = 100;
const operations = {
  checkout: "Check out commit",
  "cherry-pick": "Cherry-pick",
  revert: "Revert commit",
};

function GraphLanes({ graph, commit }: { graph: string; commit: boolean }) {
  const height = commit ? 24 : 10;
  return (
    <svg
      aria-hidden="true"
      width={Math.max(18, graph.length * 6 + 4)}
      height={height}
      className="shrink-0 overflow-visible"
    >
      {Array.from(graph, (char, index) => {
        const x = 5 + index * 6;
        const color = `var(--git-graph-lane-${(Math.floor(index / 2) % 5) + 1})`;
        if (char === "*")
          return (
            <g key={index} fill={color} stroke={color}>
              <path d={`M${x},0v${height}`} />
              <circle cx={x} cy={height / 2} r={3.5} />
            </g>
          );
        let path = "";
        switch (char) {
          case "|":
            path = `M${x},0v${height}`;
            break;
          case "/":
            path = `M${x + 6},0l-12,${height}`;
            break;
          case "\\":
            path = `M${x - 6},0l12,${height}`;
            break;
          case "-":
          case "_":
          case ".":
            path = `M${x - 3},${height / 2}h6`;
            break;
        }
        return path ? (
          <path
            key={index}
            d={path}
            fill="none"
            stroke={color}
            strokeWidth={1.5}
          />
        ) : null;
      })}
    </svg>
  );
}

export function GitGraph({ workspaceId }: { workspaceId: string }) {
  const [offset, setOffset] = useState(0);
  const [base, setBase] = useState("");
  const [search, setSearch] = useState("");
  const [selected, select] = useState("");
  const [action, choose] = useState<keyof typeof operations>();
  const [error, fail] = useState("");
  const [busy, setBusy] = useState(false);
  const q = useQuery({
    queryKey: ["scm", workspaceId, "graph", offset, search, base],
    queryFn: ({ signal }) =>
      api<string>(
        "git/graph",
        { workspaceId, action: "page", offset, query: search, base },
        signal,
      ),
  });
  const branches = useQuery({
    queryKey: ["scm", workspaceId, "graph-branches"],
    queryFn: ({ signal }) =>
      api<{ refs: string[] }>(
        "git/branches",
        { workspaceId, action: "compare" },
        signal,
      ),
  });
  const files = useQuery({
    queryKey: ["scm", workspaceId, "scope-files", "diff:commit:" + selected],
    enabled: !!selected,
    queryFn: ({ signal }) =>
      api<FileEntry[]>(
        "diff/files",
        { workspaceId, entityId: "diff:commit:" + selected },
        signal,
      ),
  });
  const details = useQuery({
    queryKey: ["scm", workspaceId, "commit-details", selected],
    enabled: !!selected,
    queryFn: ({ signal }) =>
      api<{ message: string; url: string }>(
        "git/graph",
        { workspaceId, action: "details", head: selected },
        signal,
      ),
  });
  const { refresh, refreshing } = useRefresh(() => Promise.all([q.refetch(), branches.refetch()]));
  async function explain(hash: string) {
    setBusy(true);
    try {
      const thread = await api<Thread>("chat/create", {
        workspaceId,
        provider: useSettingsStore.getState().settings.provider,
        title: msg("Explain ") + hash.slice(0, 7),
      });
      const prompt =
        "Explain the changes introduced by commit " +
        hash +
        ". Inspect its Git diff and summarize the important files and the reasons for the changes.";
      const sessions = useThreadsStore.getState();
      const draft = sessions.getDraft(thread.repo, thread.id);
      sessions.setDraft(thread.repo, thread.id, { ...draft, prompt });
      await openSidebarTab(
        workspaceId,
        "agent-session",
        thread.id,
        thread.title,
      );
      const snapshot = await api<ThreadSnapshot>("thread/send", {
        id: thread.id,
        repo: thread.repo,
        prompt,
      });
      sessions.hydrateSnapshot(snapshot);
      const current = sessions.getDraft(thread.repo, thread.id);
      if (current.prompt === prompt)
        sessions.setDraft(thread.repo, thread.id, {
          ...current,
          prompt: draft.prompt,
        });
    } catch (error) {
      useWorkspaceStore.getState().setToast(String(error));
    } finally {
      setBusy(false);
    }
  }
  const lines = q.data ? q.data.trimEnd().split("\n") : [];
  let commits = 0;
  let end = lines.length;
  for (const [index, line] of lines.entries()) {
    if (line.includes("\t") && ++commits > pageSize) {
      end = index;
      break;
    }
  }
  function changePage(next: number) {
    setOffset(next);
    select("");
    choose(undefined);
    fail("");
  }
  function viewDiff(hash: string) {
    void openSidebarTab(
      workspaceId,
      "diff",
      "diff:commit:" + hash,
      "Commit " + hash.slice(0, 7),
    ).catch((e) => fail(String(e)));
  }
  async function execute() {
    if (!action || busy) return;
    setBusy(true);
    fail("");
    try {
      await api("git/" + action, {
        workspaceId,
        head: selected,
        action: "detach",
      });
      changePage(0);
      await q.refetch();
      invalidateRepoQueries();
    } catch (e) {
      fail(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="rs-scroll git-graph @container/graph"
      aria-label={msg("Git Graph")}
    >
      <header className="flex items-center gap-2 pb-2">
        <SelectField
          className="max-w-40"
          aria-label={msg("History branch")}
          value={base}
          onValueChange={(value) => {
            setBase(value);
            changePage(0);
          }}
          options={[
            { value: "", label: msg("All branches") },
            ...(branches.data?.refs || []).map((ref) => ({
              value: ref,
              label: ref,
            })),
          ]}
        />
        <Search className="size-3.5 text-muted-foreground" />
        <input
          aria-label={msg("Search commit messages")}
          placeholder={msg("Search commit messages…")}
          value={search}
          disabled={busy}
          onChange={(event) => {
            setSearch(event.target.value);
            changePage(0);
          }}
          className="min-w-0 flex-1 rounded bg-muted px-2 py-1"
        />
        <button
          aria-label={msg("Refresh history")}
          aria-busy={refreshing} disabled={refreshing} onClick={() => void refresh()}
        >
          <RefreshIcon busy={refreshing} size={13} />
        </button>
        <button
          aria-label={msg("Newer commits")}
          disabled={busy || !offset}
          onClick={() => changePage(Math.max(0, offset - pageSize))}
        >
          <ChevronLeft size={14} />
        </button>
        <button
          aria-label={msg("Older commits")}
          disabled={busy || commits <= pageSize}
          onClick={() => changePage(offset + pageSize)}
        >
          <ChevronRight size={14} />
        </button>
      </header>
      {q.isPending && <p role="status">{msg("Loading commits…")}</p>}
      {q.isSuccess && !commits && (
        <p role="status">{search ? msg("No matching commits") : msg("No commits yet")}</p>
      )}
      {lines.slice(0, end).map((line, i) => {
        const [graph, hash, refs, timestamp, ...tail] = line.split("\t");
        const [author, ...subject] = tail.join("\t").split("\x1f");
        if (!hash)
          return (
            <div key={i} className="px-1.5">
              <GraphLanes graph={graph} commit={false} />
            </div>
          );
        return (
          <ContextMenu
            key={hash}
            onOpenChange={(open) => {
              if (open) {
                select(hash);
                choose(undefined);
                fail("");
              }
            }}
          >
            <ContextMenuTrigger asChild>
              <button
                aria-pressed={selected === hash}
                disabled={busy}
                onClick={() => {
                  select(hash);
                  choose(undefined);
                  fail("");
                }}
                onDoubleClick={() => viewDiff(hash)}
              >
                <GraphLanes graph={graph} commit />
                <code>{hash.slice(0, 7)}</code>
                {refs && <strong>{refs}</strong>}
                <span className="min-w-0 flex-1 truncate">
                  {subject.join("\x1f")}
                </span>
                <span className="hidden max-w-24 truncate text-muted-foreground @md/graph:block">
                  {author}
                </span>
                <time
                  className="text-muted-foreground"
                  dateTime={new Date(Number(timestamp) * 1000).toISOString()}
                >
                  {new Date(Number(timestamp) * 1000).toLocaleDateString(currentLanguage())}
                </time>
              </button>
            </ContextMenuTrigger>
            <ContextMenuContent>
              <ContextMenuItem onSelect={() => viewDiff(hash)}>{msg("View commit changes")}</ContextMenuItem>
              {details.data?.url && selected === hash && (
                <ContextMenuItem
                  onSelect={() =>
                    void openSidebarTab(
                      workspaceId,
                      "browser",
                      crypto.randomUUID(),
                      "Commit " + hash.slice(0, 7),
                      false,
                      false,
                      {
                        browser: {
                          entries: [details.data.url],
                          index: 0,
                          zoom: useSettingsStore.getState().settings
                            .browserZoom,
                        },
                      },
                    ).catch((e) => fail(String(e)))
                  }
                >
                  {msg("Open commit in browser")}
                </ContextMenuItem>
              )}
              <ContextMenuItem
                onSelect={() =>
                  void copyText(hash).catch((e) => fail(String(e)))
                }
              >
                {msg("Copy commit hash")}
              </ContextMenuItem>
              <ContextMenuItem
                disabled={!details.data || selected !== hash}
                onSelect={() =>
                  details.data &&
                  void copyText(details.data.message).catch((e) =>
                    fail(String(e)),
                  )
                }
              >
                {msg("Copy commit message")}
              </ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem
                disabled={busy}
                onSelect={() => void explain(hash)}
              >
                {msg("Explain changes")}
              </ContextMenuItem>
            </ContextMenuContent>
          </ContextMenu>
        );
      })}
      {selected && (
        <footer>
          {!action && files.isSuccess && (
            <div className="graph-files">
              {files.data.length ? (
                files.data.map((file) => (
                  <button
                    key={file.path}
                    title={file.path}
                    onClick={() =>
                      void openSidebarTab(
                        workspaceId,
                        "diff",
                        fileDiffEntity("diff:commit:" + selected, file.path),
                        file.path.split("/").at(-1)!,
                      ).catch((e) => fail(String(e)))
                    }
                  >
                    <code>{file.status}</code> {file.path}
                  </button>
                ))
              ) : (
                <span>{msg("Empty commit")}</span>
              )}
            </div>
          )}
          {files.error && <p role="alert">{files.error.message}</p>}
          {action ? (
            <>
              <span>
                {operations[action]} {selected.slice(0, 7)}?
              </span>
              <button disabled={busy} onClick={() => void execute()}>{msg("Confirm")}</button>
              <button disabled={busy} onClick={() => choose(undefined)}>{msg("Cancel")}</button>
            </>
          ) : (
            <>
              <button onClick={() => viewDiff(selected)}>{msg("View commit changes")}</button>
              <button
                onClick={() =>
                  void copyText(selected).catch((e) => fail(String(e)))
                }
              >
                {msg("Copy hash")}
              </button>
              {(Object.keys(operations) as (keyof typeof operations)[]).map(
                (key) => (
                  <button key={key} onClick={() => choose(key)}>
                    {operations[key]}
                  </button>
                ),
              )}
            </>
          )}
        </footer>
      )}
      {(q.error || details.error || error) && (
        <p role="alert">
          {error || q.error?.message || details.error?.message}
        </p>
      )}
    </section>
  );
}
