import { createChat } from "../../entities/session/model/create-chat";
import { SkeletonRows } from "../../shared/ui/skeleton";
import { workspaceSettings } from "../../entities/space/model/spaces";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Copy,
  Cherry,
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
import { relativeTime } from "../../shared/lib/relative-time";
import { currentLanguage, useLanguage } from "../../shared/i18n/language";
import { msg } from "../../shared/i18n/use-translate";
import { useSettled } from "../../shared/lib/use-settled";
import { RefreshIcon, useRefresh } from "@/components/ui/refresh-icon";
import { SelectField } from "@/components/ui/select";
import { Hint } from "../../shared/ui/Hint";
import { Input } from "../../shared/ui/input";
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
import "./git-graph.css";

type GraphPage = {
  commits: GitGraphCommit[];
  head: string;
  branch: string;
  hasMore: boolean;
  webBase?: string;
};

type CommitAction = "checkout" | "create-branch" | "cherry-pick" | "revert";
const ALL_BRANCHES = "__all__";
const commitActions = [
  ["create-branch", GitBranchPlus],
  ["checkout", GitCommitHorizontal],
  ["cherry-pick", Cherry],
  ["revert", RotateCcw],
] as const;

function errorText(error: unknown) {
  const text = error instanceof Error ? error.message : String(error);
  const [summary, ...details] = text.trim().split("\n");
  return [msg(summary || "Git operation failed"), ...details].join("\n");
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
  if (status === "A" || status === "?") return "text-status-success";
  if (status === "D") return "text-destructive";
  if (status === "R") return "text-agent-working";
  return "text-status-warning-text";
}

function actionLabel(action: CommitAction) {
  if (action === "checkout") return msg("Check out commit");
  if (action === "create-branch") return msg("Create branch");
  if (action === "cherry-pick") return msg("Cherry-pick");
  return msg("Revert commit");
}

const rowKey = (row: GitGraphRowModel) => row.commit.id;
const fileKey = (file: FileEntry) => file.path;

const GitGraphRow = memo(function GitGraphRow({
  model,
  graphWidth,
  selected,
  busy,
  actionsDisabled,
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
  graphWidth: number;
  selected: boolean;
  busy: boolean;
  actionsDisabled: boolean;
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
  const ref = refs.find((item) => item.kind === "head")
    ?? refs.find((item) => item.kind === "branch")
    ?? refs[0];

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
          className="git-graph-row git-graph-columns text-xs"
          onClick={() => onSelect(commit.id)}
        >
          <Hint label={refs.map((item) => item.name).join(" · ")}>
            <div className="git-graph-refs flex min-w-0 items-center gap-1 overflow-hidden pr-2">
              {ref && (
                <span
                  className={
                    "inline-flex h-[18px] min-w-0 max-w-[140px] shrink items-center gap-1 rounded border px-1.5 text-2xs leading-none " +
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
              )}
              {refs.length > 1 && (
                <span className="inline-flex h-[18px] shrink-0 items-center rounded border border-border bg-muted px-1 font-mono text-2xs leading-none text-muted-foreground">
                  +{refs.length - 1}
                </span>
              )}
            </div>
          </Hint>
          <div className="min-w-0 overflow-hidden">
            <GitGraphSvg model={model} visibleWidth={graphWidth} />
          </div>
          <button
            type="button"
            className="min-w-0 truncate pr-3 text-left text-foreground focus-visible:outline-ring"
            onDoubleClick={() => onOpenDiff(commit.id)}
          >
            {commit.subject}
          </button>
          <span className="truncate pr-2 text-muted-foreground">{commit.author}</span>
          <time
            dateTime={commit.timestamp ? new Date(commit.timestamp).toISOString() : undefined}
            className="whitespace-nowrap text-right text-2xs tabular-nums text-muted-foreground"
          >
            {commit.timestamp ? relativeTime(new Date(commit.timestamp).toISOString()) : ""}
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
          <ContextMenuItem disabled={actionsDisabled} onSelect={() => onRequestAction("create-branch", commit)}>
            <GitBranchPlus className="size-3.5" />
            {msg("Create branch")}
          </ContextMenuItem>
          <ContextMenuItem disabled={actionsDisabled} onSelect={() => onRequestAction("checkout", commit)}>
            <GitCommitHorizontal className="size-3.5" />
            {msg("Check out commit")}
          </ContextMenuItem>
          <ContextMenuItem
            disabled={actionsDisabled || isMerge}
            onSelect={() => onRequestAction("cherry-pick", commit)}
          >
            <GitBranch className="size-3.5" />
            {msg("Cherry-pick")}
          </ContextMenuItem>
          <ContextMenuItem
            disabled={actionsDisabled || isMerge}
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
  const language = useLanguage();
  const client = useQueryClient();
  const repo = useWorkspacesStore((s) => s.byId[workspaceId]?.path ?? "");
  const [selectedId, setSelectedId] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [base, setBase] = useState(ALL_BRANCHES);
  const apiBase = base === ALL_BRANCHES ? "" : base;
  const [pending, setPending] = useState<{
    action: CommitAction;
    commit: GitGraphCommit;
    branchName: string;
    expectedHead: string;
    expectedBranch: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [scrollElement, setScrollElement] = useState<HTMLDivElement | null>(null);
  const [detailElement, setDetailElement] = useState<HTMLElement | null>(null);

  useLayoutEffect(() => {
    if (detailElement) detailElement.scrollTop = 0;
  }, [selectedId, detailElement]);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 180);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    setPending(null);
    setError("");
    if (scrollElement) scrollElement.scrollTop = 0;
  }, [workspaceId, base, search, scrollElement]);

  const graph = useInfiniteQuery({
    queryKey: ["scm", workspaceId, "graph-structured", apiBase, search],
    initialPageParam: 0,
    queryFn: ({ signal, pageParam }) =>
      api<GraphPage>(
        "git/graph",
        { workspaceId, action: "structured", offset: pageParam, query: search, base: apiBase },
        signal,
      ),
    getNextPageParam: (last, _pages, offset) =>
      last.hasMore && last.commits.length ? offset + last.commits.length : undefined,
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === workspaceId ? previous : undefined,
    staleTime: 10_000,
  });

  const branches = useQuery({
    queryKey: ["scm", workspaceId, "branches", "compare"],
    queryFn: ({ signal }) =>
      api<{ refs: string[]; primary: string }>("git/branches", { workspaceId, action: "compare" }, signal),
    staleTime: 15_000,
  });

  const searched = useSettled(Boolean(search), !graph.isPlaceholderData);
  const commits = useMemo(() => {
    const seen = new Set<string>();
    const list: GitGraphCommit[] = [];
    for (const page of graph.data?.pages ?? []) {
      for (const commit of page.commits) {
        if (seen.has(commit.id)) continue;
        seen.add(commit.id);
        list.push(commit);
      }
    }
    return list;
  }, [graph.data]);
  const firstPage = graph.data?.pages[0];
  const actionsDisabled = busy || graph.isRefetching || graph.isRefetchError;
  const headId = firstPage?.head ?? "";
  const webBase = firstPage?.webBase;

  const { rows, maxLanes } = useMemo(
    () => buildGitGraphRows(commits, headId, searched),
    [commits, headId, searched],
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
    enabled: Boolean(selectedCommit),
    staleTime: 15_000,
  });

  const { refresh, refreshing } = useRefresh(async () => {
    setError("");
    await Promise.all([graph.refetch(), branches.refetch(), selectedCommit && files.refetch()]);
  }, graph.isFetching || branches.isFetching);

  const openDiff = useCallback(
    (hash: string) => {
      void openSidebarTab(
        workspaceId,
        "diff",
        "diff:commit:" + hash,
        "Commit " + hash.slice(0, 7),
        false,
        false,
      ).catch((e) => setError(errorText(e)));
    },
    [workspaceId],
  );

  const openWeb = useCallback(
    (hash: string) => {
      if (!webBase) return;
      void api("terminal/open-link", { text: webBase + hash }).catch((e) =>
        setError(errorText(e)),
      );
    },
    [webBase],
  );

  const copyHash = useCallback((hash: string) => {
    void copyText(hash).catch((e) => setError(errorText(e)));
  }, []);

  const copyMessage = useCallback((message: string) => {
    void copyText(message).catch((e) => setError(errorText(e)));
  }, []);

  const explain = useCallback(
    async (hash: string) => {
      if (!repo || busy) return;
      setBusy(true);
      setError("");
      try {
        const provider = workspaceSettings(workspaceId).provider;
        const thread = await createChat({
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
        setError(errorText(e));
      } finally {
        setBusy(false);
      }
    },
    [workspaceId, repo, busy],
  );

  const requestAction = useCallback((action: CommitAction, commit: GitGraphCommit) => {
    setSelectedId(commit.id);
    setError("");
    setPending({ action, commit, branchName: "", expectedHead: headId, expectedBranch: firstPage?.branch ?? "" });
  }, [headId, firstPage?.branch]);

  const executePending = useCallback(async () => {
    if (!pending || actionsDisabled) return;
    setBusy(true);
    setError("");
    try {
      const { action, commit, branchName, expectedHead, expectedBranch } = pending;
      const target = { workspaceId, head: commit.id, expectedHead, expectedBranch };
      if (action === "checkout") {
        await api("git/checkout", { ...target, action: "detach" });
      } else if (action === "create-branch") {
        await api("git/checkout", {
          ...target,
          action: "create-at",
          branchName: branchName.trim(),
        });
      } else if (action === "cherry-pick") {
        await api("git/cherry-pick", target);
      } else {
        await api("git/revert", target);
      }
      setPending(null);
    } catch (e) {
      setError(errorText(e));
    } finally {
      void invalidateRepoQueries(repo);
      await client.invalidateQueries({ queryKey: ["scm", workspaceId] });
      setBusy(false);
    }
  }, [pending, actionsDisabled, workspaceId, client, repo]);

  const handleSelect = useCallback((id: string) => {
    setSelectedId(id);
    setPending(null);
    setError("");
  }, []);

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.defaultPrevented) return;
      if (event.key === "Escape" && pending && !busy) {
        event.preventDefault();
        setPending(null);
        setError("");
        return;
      }
      if (event.target instanceof Element &&
          !event.target.closest(".git-graph-row") &&
          event.target.closest("input,textarea,button,[role=menu],[role=listbox]")) {
        return;
      }
      if (event.key === "Escape") {
        if (!pending && selectedId) {
          event.preventDefault();
          setSelectedId("");
        }
        return;
      }
      if (event.target instanceof Element && event.target.closest(".git-graph-details")) return;
      if (!rows.length) return;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const index = rows.findIndex((r) => r.commit.id === selectedId);
        const nextIndex =
          index < 0
            ? 0
            : Math.max(0, Math.min(rows.length - 1, index + (event.key === "ArrowDown" ? 1 : -1)));
        const nextId = rows[nextIndex].commit.id;
        setSelectedId(nextId);
        setPending(null);
        scrollElement?.querySelector<HTMLElement>(`[data-commit-id="${CSS.escape(nextId)}"]`)
          ?.scrollIntoView({ block: "nearest" });
      } else if (event.key === "Enter" && selectedCommit) {
        event.preventDefault();
        openDiff(selectedId);
      }
    },
    [rows, selectedId, selectedCommit, pending, busy, openDiff, scrollElement],
  );

  const graphWidth = Math.max(48, Math.min(220, (maxLanes + 1) * SWIMLANE_WIDTH));
  const loadError = graph.error || branches.error;
  const alert = error || (loadError && errorText(loadError));

  const branchOptions = useMemo(() => {
    const opts = [
      { value: ALL_BRANCHES, label: msg("All branches") },
      { value: "HEAD", label: msg("Current branch") },
    ];
    for (const branch of branches.data?.refs ?? []) {
      opts.push({ value: branch, label: branch });
    }
    return opts;
  }, [branches.data?.refs, language]);

  const selectedBody = useMemo(() => {
    if (!selectedCommit) return "";
    const raw = selectedCommit.message || "";
    return raw.startsWith(selectedCommit.subject)
      ? raw.slice(selectedCommit.subject.length).trim()
      : raw.trim();
  }, [selectedCommit]);

  return (
    <div
      tabIndex={-1}
      role="region"
      aria-label={msg("Git Graph")}
      className="git-graph-root flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden bg-background text-foreground outline-none"
      onKeyDown={handleKeyDown}
    >
      <div className="git-graph-toolbar">
        <SelectField
          aria-label={msg("Branch filter")}
          value={base}
          onValueChange={setBase}
          size="xs"
          className="min-w-0 max-w-[min(42%,13rem)]"
          options={branchOptions}
        />
        <div className="relative flex min-w-0 flex-1 max-w-md items-center">
          <Search className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground" />
          <Input
            density="compact"
            inset="leadingIcon"
            className={searchInput ? "pr-8" : undefined}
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
          size="icon-toolbar"
          className="ml-auto shrink-0 text-muted-foreground"
          aria-label={msg("Refresh commits")}
          aria-busy={refreshing}
          disabled={refreshing}
          onClick={() => void refresh()}
        >
          <RefreshIcon busy={refreshing} className="size-3.5" />
        </Button>
      </div>

      {alert && (
        <div className="git-graph-error">
          <span role="alert">{alert}</span>
          {loadError && (
            <Button size="xs" variant="ghost" onClick={() => void refresh()} disabled={refreshing}>
              {msg("Retry")}
            </Button>
          )}
          {error && (
            <Button size="icon-xs" variant="ghost" aria-label={msg("Dismiss error")} onClick={() => setError("")}>
              <X />
            </Button>
          )}
        </div>
      )}

      <div className="git-graph-content">
        <div className="git-graph-table" style={{ ["--lane-width" as string]: graphWidth + "px" }}>
          <div className="git-graph-heading git-graph-columns">
            <span>{msg("Branch / Tag")}</span>
            <span>{msg("Graph")}</span>
            <span>{msg("Message")}</span>
            <span>{msg("Author")}</span>
            <span className="text-right">{msg("Date")}</span>
          </div>

          <div
            ref={setScrollElement}
            className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:auto]"
          >
            {graph.isPending ? (
              <SkeletonRows label={msg("Loading commits…")} rows={12} icon trailing className="px-4" rowClassName="h-7 py-0" />
            ) : graph.error && !rows.length ? null : rows.length === 0 ? (
              <p role="status" className="p-4 text-xs text-muted-foreground">
                {searched ? msg("No matching commits") : msg("No commits yet")}
              </p>
            ) : (
              <>
                <VirtualizedList
                  rows={rows}
                  getRowKey={rowKey}
                  scrollElement={scrollElement}
                  estimateRowHeightPx={SWIMLANE_HEIGHT}
                  overscan={12}
                  activeRowKey={selectedId || undefined}
                  revealOnce
                  renderRow={(model) => (
                    <GitGraphRow
                      key={model.commit.id}
                      model={model}
                      graphWidth={graphWidth}
                      selected={model.commit.id === selectedId}
                      busy={busy}
                      actionsDisabled={actionsDisabled}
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
                {graph.hasNextPage && (
                  <div className="p-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={graph.isFetching}
                      onClick={() => void graph.fetchNextPage()}
                    >
                      {graph.isFetchingNextPage ? msg("Loading…") : msg("Load more")}
                    </Button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {selectedCommit && (
          <aside className="git-graph-details">
            <div className="git-graph-actions">
              <Hint label={msg("View commit changes")}>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  aria-label={msg("View commit changes")}
                  onClick={() => openDiff(selectedCommit.id)}
                >
                  <FileDiff />
                  {msg("Changes")}
                </Button>
              </Hint>
              {commitActions.map(([action, Icon]) => (
                <Hint key={action} label={actionLabel(action)}>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={actionLabel(action)}
                    disabled={actionsDisabled || (selectedCommit.parentIds.length > 1 && (action === "cherry-pick" || action === "revert"))}
                    onClick={() => requestAction(action, selectedCommit)}
                  >
                    <Icon />
                  </Button>
                </Hint>
              ))}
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
            {pending && (
              <form
                className="git-graph-confirm scrollbar-sleek space-y-2 p-3 text-xs"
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
                {pending.action === "create-branch" && (
                  <Input
                    density="compact"
                    autoFocus
                    aria-label={msg("Branch name")}
                    placeholder={msg("Branch name")}
                    value={pending.branchName}
                    onChange={(event) =>
                      setPending((prev) => (prev ? { ...prev, branchName: event.target.value } : null))
                    }
                    disabled={busy}
                  />
                )}
                <div className="flex items-center gap-1.5">
                  <Button
                    type="submit"
                    size="xs"
                    disabled={actionsDisabled || (pending.action === "create-branch" && !pending.branchName.trim())}
                  >
                    {msg("Confirm")}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => { setPending(null); setError(""); }}
                  >
                    {msg("Cancel")}
                  </Button>
                </div>
              </form>
            )}

            <div ref={setDetailElement} className="git-graph-detail-scroll scrollbar-sleek" tabIndex={0} aria-label={selectedCommit.subject}>
              <div className="git-graph-summary">
                <h2>{selectedCommit.subject}</h2>
                <div className="git-graph-byline">
                  <strong>{selectedCommit.author}</strong>
                  <span>{formatFullDate(selectedCommit.timestamp)}</span>
                </div>
                {selectedCommit.authorEmail && <div className="git-graph-email">{selectedCommit.authorEmail}</div>}
                <div className="git-graph-revisions">
                  <Hint label={selectedCommit.id}>
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      aria-label={msg("Copy commit hash")}
                      onClick={() => copyHash(selectedCommit.id)}
                    >
                      <span className="font-mono text-2xs">{selectedCommit.id.slice(0, 7)}</span>
                      <Copy />
                    </Button>
                  </Hint>
                  {selectedCommit.parentIds.length > 0 && (
                    <div className="flex min-w-0 flex-wrap items-center gap-1 text-2xs">
                      <span className="text-muted-foreground">{msg(selectedCommit.parentIds.length === 1 ? "Parent commit" : "Parents")}</span>
                      {selectedCommit.parentIds.map((parentId) => (
                        <Button
                          key={parentId}
                          type="button"
                          variant="ghost"
                          size="xs"
                          onClick={() => {
                            if (!commits.some(commit => commit.id === parentId)) {
                              setSearchInput(parentId);
                              setSearch(parentId);
                            }
                            handleSelect(parentId);
                          }}
                        >
                          <span className="font-mono text-2xs">{parentId.slice(0, 7)}</span>
                        </Button>
                      ))}
                    </div>
                  )}
                </div>
                {selectedBody && <p className="git-graph-message">{selectedBody}</p>}
              </div>
              <div className="git-graph-files">
                {msg("Files")}
                {files.data && <span>{files.data.length}</span>}
              </div>

              <div className="px-2 pb-2">
                {files.isPending ? (
                  <SkeletonRows label={msg("Loading files…")} rows={4} className="px-2" rowClassName="py-1.5" />
                ) : files.error ? (
                  <div className="git-graph-error">
                    <span role="alert">{errorText(files.error)}</span>
                    <Button size="xs" variant="ghost" disabled={files.isFetching} onClick={() => void files.refetch()}>
                      {msg("Retry")}
                    </Button>
                  </div>
                ) : !files.data?.length ? (
                  <p className="px-2 py-2 text-xs text-muted-foreground">{msg("No changed files")}</p>
                ) : (
                  <VirtualizedList
                    rows={files.data}
                    getRowKey={fileKey}
                    scrollElement={detailElement}
                    estimateRowHeightPx={28}
                    renderRow={(file) => {
                      const added = file.added ?? 0;
                      const deleted = file.deleted ?? 0;
                      return (
                        <button
                          key={file.path}
                          type="button"
                          className="git-graph-file flex w-full items-center gap-2 px-1 text-left text-xs [&_svg]:size-3.5"
                          onClick={() =>
                            void openSidebarTab(
                              workspaceId,
                              "diff",
                              fileDiffEntity("diff:commit:" + selectedCommit.id, file.path),
                              file.path.split("/").pop() || file.path,
                              true,
                              false,
                            ).catch((e) => setError(errorText(e)))
                          }
                        >
                          <ChangeFileIcon path={file.path} />
                          <span className="min-w-0 flex-1 truncate">
                            {file.previousPath ? `${file.previousPath} → ${file.path}` : file.path}
                          </span>
                          {!file.binary && (added > 0 || deleted > 0) && (
                            <span className="shrink-0 font-mono text-2xs tabular-nums">
                              {added > 0 && (
                                <span className="text-status-success">+{added}</span>
                              )}
                              {added > 0 && deleted > 0 && " "}
                              {deleted > 0 && <span className="text-destructive">-{deleted}</span>}
                            </span>
                          )}
                          <span
                            className={
                              "w-3.5 shrink-0 text-center font-mono text-2xs font-semibold " +
                              statusBadgeClass(file.status)
                            }
                          >
                            {file.status}
                          </span>
                        </button>
                      );
                    }}
                  />
                )}
              </div>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
