import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Copy,
  FileDiff,
  GitBranch,
  GitBranchPlus,
  GitCommitHorizontal,
  Globe,
  Hash,
  RotateCcw,
  Search,
  Sparkles,
  Tag,
  X,
} from "lucide-react";
import { currentLanguage, useLanguage } from "../../shared/i18n/language";
import { msg } from "../../shared/i18n/use-translate";
import { RefreshIcon, useRefresh } from "@/components/ui/refresh-icon";
import { SelectField } from "@/components/ui/select";
import { Button } from "../../shared/ui/button";
import { api } from "../../shared/api/client";
import { copyText } from "../../shared/lib/clipboard";
import { invalidateRepoQueries } from "../../shared/api/query-client";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { useThreadsStore } from "../../entities/session/model/threads-store";
import type { Thread, ThreadSnapshot } from "../../entities/session/model/types";
import type { FileEntry } from "../../entities/diff/model/types";
import { fileDiffEntity } from "../diff/file-diff-entity";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "../../shared/ui/context-menu";
import { VirtualizedList } from "../../shared/ui/virtualized-list";
import { ChangeFileIcon } from "./ChangeFileIcon";
import { openSidebarTab } from "./tabs";
import {
  buildGitGraphRows,
  type GitGraphCommit,
  type GitGraphRef,
  type GitGraphRowModel,
} from "./git-graph-layout";
import { GitGraphSvg, SWIMLANE_HEIGHT, SWIMLANE_WIDTH } from "./GitGraphSvg";

type GraphPage = {
  commits: GitGraphCommit[];
  head: string;
  branch: string;
  hasMore: boolean;
  webBase?: string;
};

type CommitAction = "checkout" | "create-branch" | "cherry-pick" | "revert";
const ALL_BRANCHES = "__all__";

function formatShortDate(timestamp: number) {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return "";
  const now = Date.now();
  const diff = now - timestamp;
  if (diff >= 0 && diff < 60_000) return msg("now");
  if (diff >= 0 && diff < 3_600_000) return Math.floor(diff / 60_000) + msg("m");
  if (diff >= 0 && diff < 86_400_000) return Math.floor(diff / 3_600_000) + msg("h");
  if (diff >= 0 && diff < 7 * 86_400_000) return Math.floor(diff / 86_400_000) + msg("d");
  return new Date(timestamp).toLocaleDateString(currentLanguage());
}

function formatFullDate(timestamp: number) {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return "";
  return new Date(timestamp).toLocaleString(currentLanguage());
}

function refBadgeClass(ref: GitGraphRef) {
  if (ref.kind === "head") {
    return "border-[var(--git-graph-ref)]/40 bg-[var(--git-graph-ref)]/15 text-foreground font-semibold";
  }
  if (ref.kind === "remote") {
    return "border-[var(--git-graph-remote-ref)]/40 bg-[var(--git-graph-remote-ref)]/15 text-foreground/90";
  }
  if (ref.kind === "tag") {
    return "border-border bg-muted/70 text-muted-foreground";
  }
  return "border-[var(--git-graph-base-ref)]/40 bg-[var(--git-graph-base-ref)]/15 text-foreground/90";
}

function statusBadgeClass(status: string) {
  if (status === "A" || status === "?") return "text-emerald-600 dark:text-emerald-400";
  if (status === "D") return "text-destructive";
  if (status === "R") return "text-sky-600 dark:text-sky-400";
  return "text-amber-600 dark:text-amber-400";
}

function actionLabel(action: CommitAction) {
  if (action === "checkout") return msg("Check out commit");
  if (action === "create-branch") return msg("Create branch");
  if (action === "cherry-pick") return msg("Cherry-pick");
  return msg("Revert commit");
}

const rowKey = (row: GitGraphRowModel) => row.commit.id;

const GitGraphRow = memo(function GitGraphRow({
  model,
  columns,
  graphWidth,
  selected,
  busy,
  webBase,
  onSelect,
  onOpenDiff,
  onOpenWeb,
  onCopyHash,
  onCopyMessage,
  onExplain,
  onRequestAction,
}: {
  model: GitGraphRowModel;
  columns: string;
  graphWidth: number;
  selected: boolean;
  busy: boolean;
  webBase?: string;
  onSelect: (id: string) => void;
  onOpenDiff: (id: string) => void;
  onOpenWeb: (id: string) => void;
  onCopyHash: (id: string) => void;
  onCopyMessage: (message: string) => void;
  onExplain: (id: string) => void;
  onRequestAction: (action: CommitAction, commit: GitGraphCommit) => void;
}) {
  useLanguage();
  const [menuOpen, setMenuOpen] = useState(false);
  const { commit } = model;
  const refs = commit.refs ?? [];
  const isMerge = commit.parentIds.length > 1;
  const visibleRefs = refs.slice(0, 2);
  const extraRefs = refs.length - visibleRefs.length;

  return (
    <ContextMenu
      onOpenChange={(open) => {
        setMenuOpen(open);
        if (open) onSelect(commit.id);
      }}
    >
      <ContextMenuTrigger asChild>
        <div
          data-commit-id={commit.id}
          data-current={selected || undefined}
          className={
            "grid h-7 w-full items-center px-3 text-xs transition-colors hover:bg-accent/70 " +
            (selected ? "bg-accent" : "")
          }
          style={{ gridTemplateColumns: columns }}
          onClick={() => onSelect(commit.id)}
        >
          <div className="flex min-w-0 items-center gap-1 overflow-hidden pr-2">
            {visibleRefs.map((ref) => (
              <span
                key={ref.id}
                className={
                  "inline-flex max-w-[120px] shrink-0 items-center gap-1 truncate rounded border px-1.5 py-0.5 text-[10px] leading-none " +
                  refBadgeClass(ref)
                }
              >
                {ref.kind === "tag" ? (
                  <Tag className="size-2.5 shrink-0" />
                ) : (
                  <GitBranch className="size-2.5 shrink-0" />
                )}
                <span className="truncate">{ref.name}</span>
              </span>
            ))}
            {extraRefs > 0 && (
              <span className="shrink-0 rounded border border-border bg-muted px-1 py-0.5 text-[10px] leading-none text-muted-foreground">
                +{extraRefs}
              </span>
            )}
          </div>
          <div className="min-w-0 overflow-hidden">
            <GitGraphSvg model={model} visibleWidth={graphWidth} />
          </div>
          <button
            type="button"
            className="min-w-0 truncate pr-3 text-left text-foreground outline-none"
            onClick={() => onSelect(commit.id)}
            onDoubleClick={() => onOpenDiff(commit.id)}
          >
            {commit.subject}
          </button>
          <span className="truncate pr-2 text-muted-foreground">{commit.author}</span>
          <time
            dateTime={commit.timestamp ? new Date(commit.timestamp).toISOString() : undefined}
            className="truncate text-[11px] tabular-nums text-muted-foreground"
          >
            {formatShortDate(commit.timestamp)}
          </time>
        </div>
      </ContextMenuTrigger>
      {menuOpen && (
        <ContextMenuContent className="w-56">
          <ContextMenuItem onSelect={() => onOpenDiff(commit.id)}>
            <FileDiff className="size-3.5" />
            {msg("View commit changes")}
          </ContextMenuItem>
          {webBase && (
            <ContextMenuItem onSelect={() => onOpenWeb(commit.id)}>
              <Globe className="size-3.5" />
              {msg("Open commit in browser")}
            </ContextMenuItem>
          )}
          <ContextMenuItem onSelect={() => onCopyHash(commit.id)}>
            <Hash className="size-3.5" />
            {msg("Copy commit hash")}
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => onCopyMessage(commit.message || commit.subject)}>
            <Copy className="size-3.5" />
            {msg("Copy commit message")}
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem disabled={busy} onSelect={() => onExplain(commit.id)}>
            <Sparkles className="size-3.5" />
            {msg("Explain changes")}
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem disabled={busy} onSelect={() => onRequestAction("create-branch", commit)}>
            <GitBranchPlus className="size-3.5" />
            {msg("Create branch")}
          </ContextMenuItem>
          <ContextMenuItem disabled={busy} onSelect={() => onRequestAction("checkout", commit)}>
            <GitCommitHorizontal className="size-3.5" />
            {msg("Check out commit")}
          </ContextMenuItem>
          <ContextMenuItem
            disabled={busy || isMerge}
            onSelect={() => onRequestAction("cherry-pick", commit)}
          >
            <GitBranch className="size-3.5" />
            {msg("Cherry-pick")}
          </ContextMenuItem>
          <ContextMenuItem
            disabled={busy || isMerge}
            onSelect={() => onRequestAction("revert", commit)}
          >
            <RotateCcw className="size-3.5" />
            {msg("Revert commit")}
          </ContextMenuItem>
        </ContextMenuContent>
      )}
    </ContextMenu>
  );
});

export function GitGraph({ workspaceId }: { workspaceId: string }) {
  useLanguage();
  const client = useQueryClient();
  const repo = useWorkspacesStore((s) => s.byId[workspaceId]?.path ?? "");
  const [selectedId, setSelectedId] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [base, setBase] = useState(ALL_BRANCHES);
  const apiBase = base === ALL_BRANCHES ? "" : base;
  const [extraCommits, setExtraCommits] = useState<GitGraphCommit[]>([]);
  const [hasMoreExtra, setHasMoreExtra] = useState<boolean | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [pending, setPending] = useState<{ action: CommitAction; commit: GitGraphCommit; branchName: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [scrollElement, setScrollElement] = useState<HTMLDivElement | null>(null);
  const listRegionRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 180);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    setExtraCommits([]);
    setHasMoreExtra(null);
  }, [workspaceId, base, search]);

  const firstPage = useQuery({
    queryKey: ["scm", workspaceId, "graph-structured", apiBase, search],
    queryFn: ({ signal }) =>
      api<GraphPage>(
        "git/graph",
        { workspaceId, action: "structured", offset: 0, query: search, base: apiBase },
        signal,
      ),
    staleTime: 10_000,
  });

  const branches = useQuery({
    queryKey: ["scm", workspaceId, "branches", "compare"],
    queryFn: ({ signal }) =>
      api<{ refs: string[]; primary: string }>("git/branches", { workspaceId, action: "compare" }, signal),
    staleTime: 15_000,
  });

  const commits = useMemo(() => {
    const baseList = firstPage.data?.commits ?? [];
    if (!extraCommits.length) return baseList;
    const seen = new Set(baseList.map((c) => c.id));
    const merged = [...baseList];
    for (const c of extraCommits) {
      if (!seen.has(c.id)) {
        seen.add(c.id);
        merged.push(c);
      }
    }
    return merged;
  }, [firstPage.data?.commits, extraCommits]);

  const hasMore = hasMoreExtra ?? Boolean(firstPage.data?.hasMore);
  const headId = firstPage.data?.head ?? "";
  const webBase = firstPage.data?.webBase;

  const { rows, maxLanes } = useMemo(
    () => buildGitGraphRows(commits, headId),
    [commits, headId],
  );

  const selectedCommit = useMemo(
    () => commits.find((c) => c.id === selectedId) ?? null,
    [commits, selectedId],
  );

  const files = useQuery({
    queryKey: ["scm", workspaceId, "commit", selectedId],
    queryFn: ({ signal }) =>
      api<FileEntry[]>(
        "diff/files",
        { workspaceId, entityId: "diff:commit:" + selectedId },
        signal,
      ),
    enabled: Boolean(selectedId),
    staleTime: 15_000,
  });

  const { refresh, refreshing } = useRefresh(async () => {
    setExtraCommits([]);
    setHasMoreExtra(null);
    await Promise.all([firstPage.refetch(), branches.refetch()]);
    if (selectedId) await files.refetch();
  }, firstPage.isFetching || branches.isFetching);

  const loadMore = useCallback(async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    setError("");
    try {
      const next = await api<GraphPage>("git/graph", {
        workspaceId,
        action: "structured",
        offset: commits.length,
        query: search,
        base: apiBase,
      });
      setExtraCommits((prev) => [...prev, ...next.commits]);
      setHasMoreExtra(next.hasMore);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoadingMore(false);
    }
  }, [loadingMore, hasMore, workspaceId, commits.length, search, apiBase]);

  const openDiff = useCallback(
    (hash: string) => {
      void openSidebarTab(
        workspaceId,
        "diff",
        "diff:commit:" + hash,
        "Commit " + hash.slice(0, 7),
        false,
        false,
      ).catch((e) => setError(String(e)));
    },
    [workspaceId],
  );

  const openWeb = useCallback(
    (hash: string) => {
      if (!webBase) return;
      void openSidebarTab(
        workspaceId,
        "browser",
        crypto.randomUUID(),
        "Commit " + hash.slice(0, 7),
        false,
        false,
        {
          browser: {
            entries: [webBase + hash],
            index: 0,
            zoom: useSettingsStore.getState().settings.browserZoom,
          },
        },
      ).catch((e) => setError(String(e)));
    },
    [workspaceId, webBase],
  );

  const copyHash = useCallback((hash: string) => {
    void copyText(hash).catch((e) => setError(String(e)));
  }, []);

  const copyMessage = useCallback((message: string) => {
    void copyText(message).catch((e) => setError(String(e)));
  }, []);

  const explain = useCallback(
    async (hash: string) => {
      if (!repo || busy) return;
      setBusy(true);
      setError("");
      try {
        const provider = useSettingsStore.getState().settings.provider;
        const thread = await api<Thread>("chat/create", {
          workspaceId,
          title: "Explain " + hash.slice(0, 7),
          provider,
        });
        const prompt =
          "Explain the changes introduced by commit " +
          hash +
          ". Inspect its Git diff and summarize the important files and the reasons for the changes.";
        const sessions = useThreadsStore.getState();
        const draft = sessions.getDraft(thread.repo, thread.id);
        sessions.setDraft(thread.repo, thread.id, { ...draft, prompt });
        await openSidebarTab(workspaceId, "agent-session", thread.id, thread.title, false, false);
        const snapshot = await api<ThreadSnapshot>("thread/send", {
          id: thread.id,
          repo: thread.repo,
          prompt,
        });
        sessions.hydrateSnapshot(snapshot);
        const current = sessions.getDraft(thread.repo, thread.id);
        if (current.prompt === prompt) {
          sessions.setDraft(thread.repo, thread.id, { ...current, prompt: draft.prompt });
        }
      } catch (e) {
        setError(String(e));
      } finally {
        setBusy(false);
      }
    },
    [workspaceId, repo, busy],
  );

  const requestAction = useCallback((action: CommitAction, commit: GitGraphCommit) => {
    setSelectedId(commit.id);
    setError("");
    setPending({ action, commit, branchName: "" });
  }, []);

  const executePending = useCallback(async () => {
    if (!pending) return;
    setBusy(true);
    setError("");
    try {
      const { action, commit, branchName } = pending;
      if (action === "checkout") {
        await api("git/checkout", { workspaceId, head: commit.id, action: "detach" });
      } else if (action === "create-branch") {
        await api("git/checkout", {
          workspaceId,
          head: commit.id,
          action: "create-at",
          branchName: branchName.trim(),
        });
      } else if (action === "cherry-pick") {
        await api("git/cherry-pick", { workspaceId, head: commit.id });
      } else {
        await api("git/revert", { workspaceId, head: commit.id });
      }
      setPending(null);
      setExtraCommits([]);
      setHasMoreExtra(null);
      invalidateRepoQueries(repo);
      await client.invalidateQueries({ queryKey: ["scm", workspaceId] });
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }, [pending, workspaceId, client, repo]);

  const handleSelect = useCallback((id: string) => {
    setSelectedId(id);
    setPending(null);
    setError("");
  }, []);

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.target instanceof Element && event.target.closest("input,textarea,[role=menu]")) {
        return;
      }
      if (event.key === "Escape") {
        if (pending) {
          event.preventDefault();
          setPending(null);
        } else if (selectedId) {
          event.preventDefault();
          setSelectedId("");
        }
        return;
      }
      if (!rows.length) return;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const index = rows.findIndex((r) => r.commit.id === selectedId);
        const nextIndex =
          index < 0
            ? 0
            : Math.max(0, Math.min(rows.length - 1, index + (event.key === "ArrowDown" ? 1 : -1)));
        setSelectedId(rows[nextIndex].commit.id);
        setPending(null);
      } else if (event.key === "Enter" && selectedId) {
        event.preventDefault();
        openDiff(selectedId);
      }
    },
    [rows, selectedId, pending, openDiff],
  );

  const graphWidth = Math.max(48, Math.min(220, (maxLanes + 1) * SWIMLANE_WIDTH));
  const columns = `144px ${graphWidth}px minmax(160px, 1fr) 104px 72px`;
  const minTableWidth = 144 + graphWidth + 160 + 104 + 72 + 24;

  const branchOptions = useMemo(() => {
    const opts = [
      { value: ALL_BRANCHES, label: msg("All branches") },
      { value: "HEAD", label: msg("Current branch") },
    ];
    for (const branch of branches.data?.refs ?? []) {
      opts.push({ value: branch, label: branch });
    }
    return opts;
  }, [branches.data?.refs]);

  const selectedBody = useMemo(() => {
    if (!selectedCommit) return "";
    const raw = selectedCommit.message || "";
    return raw.startsWith(selectedCommit.subject)
      ? raw.slice(selectedCommit.subject.length).trim()
      : raw.trim();
  }, [selectedCommit]);

  return (
    <div
      ref={listRegionRef}
      tabIndex={-1}
      role="region"
      aria-label={msg("Git Graph")}
      className="flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden bg-background text-foreground outline-none"
      onKeyDown={handleKeyDown}
    >
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-3">
        <SelectField
          aria-label={msg("Branch filter")}
          value={base}
          onValueChange={setBase}
          size="sm"
          className="max-w-52"
          options={branchOptions}
        />
        <div className="relative flex min-w-0 flex-1 max-w-md items-center">
          <Search className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground" />
          <input
            aria-label={msg("Search commit messages")}
            placeholder={msg("Search commits…")}
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape" && searchInput) {
                event.stopPropagation();
                setSearchInput("");
              }
            }}
            className="h-8 w-full rounded-md border border-border bg-input/40 pr-7 pl-8 text-xs text-foreground outline-none focus:border-ring"
          />
          {searchInput && (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className="absolute right-1 size-6"
              aria-label={msg("Clear search")}
              onClick={() => setSearchInput("")}
            >
              <X className="size-3" />
            </Button>
          )}
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="ml-auto shrink-0"
          aria-label={msg("Refresh commits")}
          aria-busy={refreshing}
          disabled={refreshing}
          onClick={() => void refresh()}
        >
          <RefreshIcon busy={refreshing} className="size-4" />
        </Button>
      </div>

      {(error || firstPage.error) && (
        <div
          role="alert"
          className="shrink-0 border-b border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          {error || String(firstPage.error)}
        </div>
      )}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="scrollbar-sleek flex min-w-0 flex-1 flex-col overflow-x-auto overflow-y-hidden [scrollbar-gutter:auto]">
          <div
            className="grid h-7 shrink-0 items-center border-b border-border px-3 text-[11px] font-medium text-muted-foreground"
            style={{ gridTemplateColumns: columns, minWidth: minTableWidth }}
          >
            <span>{msg("Branch / Tag")}</span>
            <span>{msg("Graph")}</span>
            <span>{msg("Message")}</span>
            <span>{msg("Author")}</span>
            <span>{msg("Date")}</span>
          </div>

          <div
            ref={setScrollElement}
            className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto"
          >
            {firstPage.isPending ? (
              <p role="status" className="p-4 text-xs text-muted-foreground">
                {msg("Loading commits…")}
              </p>
            ) : rows.length === 0 ? (
              <p role="status" className="p-4 text-xs text-muted-foreground">
                {search ? msg("No matching commits") : msg("No commits yet")}
              </p>
            ) : (
              <div style={{ minWidth: minTableWidth }}>
                <VirtualizedList
                  rows={rows}
                  getRowKey={rowKey}
                  scrollElement={scrollElement}
                  estimateRowHeightPx={SWIMLANE_HEIGHT}
                  overscan={12}
                  activeRowKey={selectedId || undefined}
                  revealActiveRowOnKeyChangeOnly
                  renderRow={(model) => (
                    <GitGraphRow
                      key={model.commit.id}
                      model={model}
                      columns={columns}
                      graphWidth={graphWidth}
                      selected={model.commit.id === selectedId}
                      busy={busy}
                      webBase={webBase}
                      onSelect={handleSelect}
                      onOpenDiff={openDiff}
                      onOpenWeb={openWeb}
                      onCopyHash={copyHash}
                      onCopyMessage={copyMessage}
                      onExplain={(id) => void explain(id)}
                      onRequestAction={requestAction}
                    />
                  )}
                />
                {hasMore && (
                  <div className="p-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={loadingMore}
                      onClick={() => void loadMore()}
                    >
                      {loadingMore ? msg("Loading…") : msg("Load more")}
                    </Button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {selectedCommit && (
          <aside className="scrollbar-sleek flex w-[min(300px,42%)] min-w-56 shrink-0 flex-col overflow-x-hidden overflow-y-auto border-l border-border bg-card/30">
            {pending && (
              <form
                className="space-y-2 border-b border-border bg-muted/60 p-3 text-xs"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (pending.action !== "create-branch" || pending.branchName.trim()) {
                    void executePending();
                  }
                }}
              >
                <p className="font-medium text-foreground">
                  {actionLabel(pending.action)} {pending.commit.id.slice(0, 7)}?
                </p>
                <p className="truncate text-muted-foreground">{pending.commit.subject}</p>
                {pending.action === "create-branch" && (
                  <input
                    autoFocus
                    aria-label={msg("Branch name")}
                    placeholder={msg("Branch name")}
                    value={pending.branchName}
                    onChange={(event) =>
                      setPending((prev) => (prev ? { ...prev, branchName: event.target.value } : null))
                    }
                    className="h-7 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-ring"
                  />
                )}
                <div className="flex items-center gap-1.5">
                  <Button
                    type="submit"
                    size="xs"
                    disabled={busy || (pending.action === "create-branch" && !pending.branchName.trim())}
                  >
                    {msg("Confirm")}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setPending(null)}
                  >
                    {msg("Cancel")}
                  </Button>
                </div>
              </form>
            )}

            <div className="space-y-3 p-4">
              <div className="flex items-start gap-2">
                <h2 className="min-w-0 flex-1 break-words text-sm font-semibold text-foreground">
                  {selectedCommit.subject}
                </h2>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={msg("Close commit details")}
                  onClick={() => {
                    setSelectedId("");
                    setPending(null);
                  }}
                >
                  <X className="size-3.5" />
                </Button>
              </div>

              <div className="flex flex-wrap gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  className="max-w-full"
                  onClick={() => openDiff(selectedCommit.id)}
                >
                  <FileDiff className="size-3.5 shrink-0" />
                  <span className="truncate">{msg("View commit changes")}</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  className="max-w-full"
                  disabled={busy}
                  onClick={() => requestAction("create-branch", selectedCommit)}
                >
                  <span className="truncate">{msg("Create branch")}</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  className="max-w-full"
                  disabled={busy}
                  onClick={() => requestAction("checkout", selectedCommit)}
                >
                  <span className="truncate">{msg("Check out commit")}</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  className="max-w-full"
                  disabled={busy || selectedCommit.parentIds.length > 1}
                  onClick={() => requestAction("cherry-pick", selectedCommit)}
                >
                  <span className="truncate">{msg("Cherry-pick")}</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  className="max-w-full"
                  disabled={busy || selectedCommit.parentIds.length > 1}
                  onClick={() => requestAction("revert", selectedCommit)}
                >
                  <span className="truncate">{msg("Revert commit")}</span>
                </Button>
              </div>

              {selectedBody && (
                <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-foreground/90">
                  {selectedBody}
                </p>
              )}

              <div className="space-y-0.5 text-xs text-muted-foreground">
                <div className="truncate">
                  {selectedCommit.author}
                  {selectedCommit.authorEmail ? ` <${selectedCommit.authorEmail}>` : ""}
                </div>
                <div>{formatFullDate(selectedCommit.timestamp)}</div>
              </div>

              <div className="flex min-w-0 items-center gap-1.5">
                <span className="break-all font-mono text-[11px] text-muted-foreground">
                  {selectedCommit.id}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={msg("Copy commit hash")}
                  onClick={() => copyHash(selectedCommit.id)}
                >
                  <Copy className="size-3" />
                </Button>
              </div>

              {selectedCommit.parentIds.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="text-muted-foreground">{msg("Parents")}</span>
                  {selectedCommit.parentIds.map((parentId) => (
                    <Button
                      key={parentId}
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() => setSelectedId(parentId)}
                    >
                      <span className="font-mono text-[11px]">{parentId.slice(0, 7)}</span>
                    </Button>
                  ))}
                </div>
              )}
            </div>

            <div className="border-t border-border px-4 py-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              {msg("Files")}
              {files.data ? ` (${files.data.length})` : ""}
            </div>

            <div className="flex-1 px-2 pb-3">
              {files.isPending ? (
                <p className="px-2 py-2 text-xs text-muted-foreground">{msg("Loading files…")}</p>
              ) : files.error ? (
                <p role="alert" className="px-2 py-2 text-xs text-destructive">
                  {String(files.error)}
                </p>
              ) : !files.data?.length ? (
                <p className="px-2 py-2 text-xs text-muted-foreground">{msg("No changed files")}</p>
              ) : (
                files.data.map((file) => {
                  const added = file.added ?? 0;
                  const deleted = file.deleted ?? 0;
                  return (
                    <button
                      key={file.path}
                      type="button"
                      className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-accent"
                      onClick={() =>
                        void openSidebarTab(
                          workspaceId,
                          "diff",
                          fileDiffEntity("diff:commit:" + selectedCommit.id, file.path),
                          file.path.split("/").pop() || file.path,
                          true,
                          false,
                        ).catch((e) => setError(String(e)))
                      }
                    >
                      <ChangeFileIcon path={file.path} />
                      <span className="min-w-0 flex-1 truncate">
                        {file.previousPath ? `${file.previousPath} → ${file.path}` : file.path}
                      </span>
                      {!file.binary && (added > 0 || deleted > 0) && (
                        <span className="shrink-0 font-mono text-[11px] tabular-nums">
                          {added > 0 && (
                            <span className="text-emerald-600 dark:text-emerald-400">+{added}</span>
                          )}
                          {added > 0 && deleted > 0 && " "}
                          {deleted > 0 && <span className="text-destructive">-{deleted}</span>}
                        </span>
                      )}
                      <span
                        className={
                          "w-3.5 shrink-0 text-center font-mono text-[11px] font-semibold " +
                          statusBadgeClass(file.status)
                        }
                      >
                        {file.status}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
