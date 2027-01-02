import { SkeletonRows } from "../../shared/ui/skeleton";
import { offerDiscardUndo } from "../../features/git-index/model/discard-undo";
import { currentLanguage } from "../../shared/i18n/language";
import { msg as translate, t } from "../../shared/i18n/use-translate";
import { RefreshButton, RefreshIcon, useRefresh } from "@/components/ui/refresh-icon";
import { useFileIntent } from "./useFileIntent";
import { confirmAction } from "../../shared/ui/confirm-dialog";
import { Button } from "../../shared/ui/button";
import { HoverCard, HoverCardTrigger, HoverCardContent } from "../../shared/ui/hover-card";
import { FileListing } from "./FileListing";
import { useCombinedNavigation } from "../diff/combined-navigation";
import { hasUnsavedPath } from "../editor/buffers";
import { ChangedFileMenu } from "./ChangedFileMenu";
import { useWorkspaceStore } from "../../entities/ui-layout/model/ui-layout-store";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { projectSpaceId, spaceName, useSpaces } from "../../entities/space/model/spaces";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type RefObject } from "react";
import { osPlatform } from "../../app/platform";
import { useTabsStore } from "../../entities/workspace-layout/model/tabs-store";
import { Popover, PopoverTrigger, PopoverContent } from "../../shared/ui/popover";
import { usePanelMemory } from "./usePanelMemory";
import { usePanelScroll } from "./usePanelScroll";
import { SubmoduleRow } from "./SubmoduleRow";
import { ChangeFileIcon } from "./ChangeFileIcon";
import { ReviewNotesShelf, type WorkspaceNote } from "./ReviewNotesShelf";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { updateProject, updateWorkspace } from "../../shared/api/workspaces";
import { Dialog, DialogContent, DialogTitle } from "../../shared/ui/dialog";
import { Command, CommandInput, CommandList, CommandItem, CommandEmpty } from "../../shared/ui/command";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BookmarkCheck,
  BookmarkPlus,
  Check,
  ChevronDown,
  ArrowUp,
  ArrowDownUp,
  CloudUpload,
  Loader2,
  ExternalLink,
  File,
  GitCompareArrows,
  Globe,
  GitGraph,
  GitBranch,
  Trash2,
  MessageSquare,
  Settings2,
  ListTree,
  MoreHorizontal,
  Search,
  X,
  List,
  Minus,
  Plus,
  Sparkles,
  Undo2,
} from "lucide-react";
import type { FileEntry } from "../../entities/diff/model/types";
import {
  ChangeScopeBar,
  SectionHeader,
  allScopeDetail,
  fileCount,
  uncommittedScopeDetail,
  useChangeScope,
  type GitHistory,
} from "./ChangeScope";
import { api } from "../../shared/api/client";
import {
  useGitStateQuery,
  invalidateRepoQueries,
  queryKeys,
  type GitFile,
  type GitState,
} from "../../shared/api/query-client";
import { stageOrUnstageFile } from "../../features/git-index/model/git-index";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "../../shared/ui/dropdown-menu";
import { Hint } from "../../shared/ui/Hint";
import { openSidebarTab } from "./tabs";
import { fileDiffEntity } from "../diff/file-diff-entity";
import { followCommittedFiles } from "../diff/follow-file-diff";
import { CommitTemplatesPopover, CommitTemplateSlashMenu, type TemplatePopoverView } from "./CommitTemplates";
import { applyCommitTemplate, filterCommitTemplates, isCommitMessageSaved, templateFromMessage, type CommitTemplate } from "./commit-templates";

const BASE_PAGE_SIZE = 50;

function ViewAllChanges({ onClick }: { onClick: () => void }) {
  const label = translate("View all");
  return (
    <Hint label={label}>
      <Button variant="ghost" size="icon-xs" className="scm-view-all size-5" aria-label={label} onClick={onClick}>
        <GitCompareArrows className="size-3.5" />
        <span>{label}</span>
      </Button>
    </Hint>
  );
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^Error:\s*/, "");

function syncTextareaHeight(el: HTMLTextAreaElement) {
  const previousScrollTop = el.scrollTop;
  el.style.height = "0px";
  const scrollHeight = el.scrollHeight;
  if (scrollHeight <= 0) {
    el.style.height = "";
    el.style.overflowY = "";
    return;
  }
  const style = getComputedStyle(el);
  const borderY =
    style.boxSizing === "border-box"
      ? (parseFloat(style.borderTopWidth) || 0) + (parseFloat(style.borderBottomWidth) || 0)
      : 0;
  const maxHeight = parseFloat(style.maxHeight);
  const contentHeight = scrollHeight + borderY;
  const hasMax = Number.isFinite(maxHeight) && maxHeight > 0;
  const nextHeight = hasMax ? Math.min(contentHeight, maxHeight) : contentHeight;
  const overflows = hasMax && contentHeight > maxHeight + 1;
  el.style.height = `${Math.ceil(nextHeight)}px`;
  el.style.overflowY = overflows ? "auto" : "hidden";
  if (overflows) el.scrollTop = previousScrollTop;
}

function CommitMessageTextarea({
  value,
  placeholder,
  ariaLabel,
  textareaRef,
  disabled,
  onChange,
  onKeyDown,
}: {
  value: string;
  placeholder: string;
  ariaLabel: string;
  textareaRef?: RefObject<HTMLTextAreaElement | null>;
  disabled?: boolean;
  onChange: (value: string) => void;
  onKeyDown?: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
}) {
  const fallbackRef = useRef<HTMLTextAreaElement>(null);
  const ref = textareaRef ?? fallbackRef;

  useLayoutEffect(() => {
    if (ref.current) syncTextareaHeight(ref.current);
  }, [value, ref]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let lastWidth = el.clientWidth;
    const onResize = () => syncTextareaHeight(el);
    window.addEventListener("resize", onResize);
    if (typeof ResizeObserver === "undefined") {
      return () => window.removeEventListener("resize", onResize);
    }
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === lastWidth) return;
      lastWidth = el.clientWidth;
      syncTextareaHeight(el);
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", onResize);
    };
  }, [ref]);

  return (
    <textarea
      ref={ref}
      className="w-full resize-none appearance-none rounded-md bg-control px-2 py-1.5 pr-8 text-xs text-foreground shadow-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
      placeholder={placeholder}
      disabled={disabled}
      aria-label={ariaLabel}
      rows={3}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={onKeyDown}
    />
  );
}

function UntrackedCount({ ws, path, paths }: { ws: string; path: string; paths: string[] }) {
  const { data } = useQuery({
    queryKey: ["scm", ws, "line-counts", paths],
    queryFn: ({ signal }) => api<Record<string, number>>("fs/line-counts", { workspaceId: ws, paths }, signal),
    placeholderData: (previous, previousQuery) => previousQuery?.queryKey[1] === ws ? previous : undefined,
    gcTime: 15000,
  });
  const added = data?.[path];
  return added ? <span className="add">+{added}</span> : null;
}

type ScmError = {
  summary: string;
  reason?: string;
  detail?: string;
  collapsible: boolean;
  hookFix?: boolean;
  pushRejected?: boolean;
  needsIdentity?: boolean;
};

class ScmStepError extends Error {
  code?: string;
  allowHookFix?: boolean;
  overrideSummary?: string;
  constructor(err: unknown, opts: { allowHookFix?: boolean; overrideSummary?: string } = {}) {
    super(message(err));
    this.code = errorCodeOf(err);
    this.allowHookFix = opts.allowHookFix;
    this.overrideSummary = opts.overrideSummary;
  }
}

function errorCodeOf(e: unknown): string | undefined {
  return e && typeof e === "object" && "code" in e && typeof (e as { code?: unknown }).code === "string"
    ? (e as { code: string }).code
    : undefined;
}

function toScmError(e: unknown): ScmError {
  const raw = message(e).trim();
  const code = errorCodeOf(e);
  const allowHookFix = e instanceof ScmStepError ? Boolean(e.allowHookFix) : false;
  const overrideSummary = e instanceof ScmStepError ? e.overrideSummary : undefined;
  const lines = raw ? raw.split(/\r?\n/) : [];
  const syncPrefix = "Pulled changes, but push failed: ";
  const rawSummary = lines[0] || "";
  const reason = rawSummary.startsWith(syncPrefix)
    ? translate("Pulled changes, but push failed") + ": " + translate(rawSummary.slice(syncPrefix.length))
    : translate(rawSummary || "Git operation failed");
  const commitError = code === "git_index_locked"
    ? translate("Git index locked. Wait for the other Git operation to finish and retry.")
    : code === "git_signing_failed"
      ? translate("Git could not sign the commit. Check your signing key and try again.")
      : code === "git_nothing_to_commit"
        ? translate("Nothing to commit. Review the staged files.")
        : undefined;
  const summary = overrideSummary ?? commitError ?? reason;
  const detail = (commitError ? lines : lines.slice(1)).join("\n").trim() || undefined;
  const collapsible = !!code && (code.startsWith("git_remote_") || code === "git_push_auth" || code === "git_push_rejected");
  const needsIdentity = code === "git_identity_required";
  const pushRejected = code === "git_push_rejected";
  const hookFix = allowHookFix && code === "git_hook_failed";
  return { summary, reason: overrideSummary ? reason : undefined, detail, collapsible, hookFix, pushRejected, needsIdentity };
}

export function primaryAction(
  s: Pick<GitState, "staged" | "unstaged" | "upstreamBranch" | "ahead" | "behind" | "trackingRemotes" | "upstreamGone"> &
    Partial<Pick<GitState, "upstreamRemote" | "preferredRemote">>,
) {
  if (s.staged?.length) return "Commit";
  if (s.unstaged?.length) return "Stage Files";
  if (s.trackingRemotes?.length) return "Track Branch";
  if (!s.upstreamBranch) return "Publish Branch";
  if (s.upstreamGone) return "Fetch";
  if (s.behind) {
    const separatePush = s.preferredRemote && s.preferredRemote !== s.upstreamRemote;
    return s.ahead && !separatePush && s.upstreamRemote !== "." ? "Sync" : "Pull";
  }
  return "Push";
}

function percent(part: number, total: number) {
  return total ? Math.round((part / total) * 100) : 0;
}

export function SourceControl({
  ws,
  repo,
  base: workspaceBase,
  createReview,
  createLabel,
  onReveal,
}: {
  ws: string;
  repo: string;
  base: string;
  createReview?: () => void;
  createLabel?: string;
  onReveal: (path: string) => void;
}) {
  const intent = useFileIntent(ws);
  const prefs = useSettingsStore((s) => s.settings);
  const workspace = useWorkspacesStore((s) => s.byId[ws]);
  const project = useProjectsStore((s) => s.byId[workspace?.projectId ?? ""]);
  const review = workspace?.review;
  const openReviewLabel = review?.provider === "GitLab" ? translate("Open MR") : translate("Open PR");
  const [showNotes, setShowNotes] = useState(false);
  const [detailMode, setDetailMode] = usePanelMemory<string>("details", "all", "");
  const detailed = detailMode === "expanded";
  const [basePicker, setBasePicker] = useState(false);
  const [baseQuery, setBaseQuery] = useState("");
  const [baseLimit, setBaseLimit] = useState(BASE_PAGE_SIZE);
  const baseList = useRef<HTMLDivElement>(null);
  const [scrollElement, setScrollElement] = useState<HTMLDivElement | null>(null);
  const activeTab = useTabsStore((store) => {
    const group = store.groupsByWorktree[ws]?.find((group) => group.id === store.activeGroupIdByWorktree[ws]);
    return store.tabsByWorktree[ws]?.find((tab) => tab.id === group?.activeTabId);
  });
  const [filterOpen, setFilterOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const filterButton = useRef<HTMLButtonElement>(null);
  const branchMenuWidth = useWorkspaceStore((s) => Math.min(256, s.dockWidth - 24));
  const filterQuery = filter.trim().toLowerCase();
  function closeFileFilter(clear = false) {
    setFilterOpen(false);
    if (clear) setFilter("");
    requestAnimationFrame(() => filterButton.current?.focus());
  }
  const [tree, setTree] = useState(() => {
    try {
      return localStorage.getItem("soviff.scm.tree") === "true";
    } catch {
      return false;
    }
  });
  const navigation = useCombinedNavigation((state) => tree && activeTab ? state[activeTab.id] : undefined);
  const git = useGitStateQuery(repo),
    s = git.data,
    client = useQueryClient();
  const errorRef = useRef<HTMLDivElement>(null);
  const [msg, setMsg] = usePanelMemory<string>("draft", ws, "");
  const draftRevision = useRef(0);
  const commitInputRef = useRef<HTMLTextAreaElement>(null);
  const commitFocusFrame = useRef(0);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [templateView, setTemplateView] = useState<TemplatePopoverView>({ mode: "list" });
  const [slashIndex, setSlashIndex] = useState(0);
  const [slashDismissed, setSlashDismissed] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [busy, setBusy] = useState(""),
    [error, setError] = useState<ScmError | null>(null),
    [identityPending, setIdentityPending] = useState<
      "Commit" | "Amend" | "Commit & Push" | "Commit & Sync" | null
    >(null),
    [authorName, setAuthorName] = useState(""),
    [authorEmail, setAuthorEmail] = useState(""),
    [picker, pick] = useState(false),
    [branch, branchName] = useState(""),
    [confirm, ask] = useState<{
      action: string;
      path?: string;
      hash?: string;
      operation?: string;
      snapshot?: ReturnType<typeof expected> & {
        remote?: string;
        remoteURL?: string;
        destination?: string;
        expectedRemoteURLs?: string[];
      };
      discards?: string[];
      untracked?: boolean;
    } | null>(null);
  const fail = (err: unknown) => setError(err ? toScmError(err) : null);
  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [error]);
  const post = <T,>(route: string, data: object = {}) =>
    api<T>("git/" + route, { repo, workspaceId: ws, ...data });
  const operation = useQuery({
    queryKey: ["scm", ws, "operation", s?.indexTree, s?.head],
    enabled: !!s,
    placeholderData: (previous) => previous,
    queryFn: () => post<string>("operation/state"),
  });
  const branches = useQuery({
    queryKey: ["scm", ws, "branches"],
    enabled: picker,
    queryFn: () => post<string[]>("branches"),
  });
  const choices = useQuery({
    queryKey: ["scm", ws, "comparison-branches", s?.preferredRemote, s?.head],
    enabled: !!s,
    queryFn: () =>
      post<{ refs: string[]; primary: string }>("branches", {
        action: "compare",
        remote: s?.preferredRemote || s?.upstreamRemote || s?.remotes[0] || "origin",
      }),
  });
  const primaryBase = choices.data?.primary || "HEAD";
  const worktreeBase = workspace?.comparisonBaseRef ?? workspaceBase;
  const pinnedBase = worktreeBase || project?.comparisonBaseRef;
  const upstreamBase = s?.upstreamRemote && s.upstreamBranch
    ? s.upstreamRemote === "." ? s.upstreamBranch : s.upstreamRemote + "/" + s.upstreamBranch
    : "";
  const preferredBase = pinnedBase || (prefs.sourceControlCompareAgainstUpstream && upstreamBase);
  const base = preferredBase || primaryBase;
  const baseReady = Boolean(preferredBase || choices.isFetched);
  const baseOptions = useMemo(() => {
    if (!basePicker || !choices.data) return [];
    const query = baseQuery.trim().toLowerCase();
    const refs = choices.data.refs.filter((ref) => ref.toLowerCase().includes(query));
    const current = refs.indexOf(base);
    if (current > 0) refs.unshift(...refs.splice(current, 1));
    return refs;
  }, [basePicker, choices.data, base, baseQuery]);
  const showStats = detailed && !operation.data;
  const stats = useQuery({
    queryKey: ["scm", ws, "stats", base, s?.head, s?.indexTree, showStats ? s?.unstaged : undefined],
    enabled: !!s && showStats && baseReady,
    queryFn: ({ signal }) =>
      api<Record<string, { added: number; deleted: number }>>("git/numstat-breakdown", { repo, workspaceId: ws, base }, signal),
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === ws && previousQuery.queryKey[3] === base ? previous : undefined,
  });
  const reviewNotes = useQuery({
    queryKey: ["workspace-review-notes", ws],
    enabled: !!s,
    queryFn: ({ signal }) =>
      api<WorkspaceNote[]>("diff/comments", { workspaceId: ws, action: "open-workspace" }, signal),
  });
  const projectId = workspace?.projectId ?? "";
  const spaces = useSpaces();
  const spaceId = projectSpaceId(project, spaces);
  const space = spaces.find((item) => item.id === spaceId);
  const commitTemplatesQuery = useQuery({
    queryKey: ["commit-templates", projectId, spaceId],
    enabled: !!s,
    queryFn: async () => {
      const res = await api<CommitTemplate[]>("commit-templates/list", { projectId, spaceId });
      return Array.isArray(res) ? res : [];
    },
  });
  const commitTemplates = commitTemplatesQuery.data ?? [];
  const templateCtx = useMemo(
    () => ({
      branch: s?.branch,
      projectName: project?.displayName,
      linkedItems: workspace?.linkedItems,
    }),
    [s?.branch, project?.displayName, workspace?.linkedItems],
  );
  const slashMatches = useMemo(() => {
    if (!msg.startsWith("/") || templatesOpen || slashDismissed) return [];
    return filterCommitTemplates(commitTemplates, msg.slice(1)).slice(0, 6);
  }, [msg, templatesOpen, slashDismissed, commitTemplates]);
  const activeSlashIndex = slashMatches.length ? Math.min(slashIndex, slashMatches.length - 1) : 0;
  const draftAlreadySaved = useMemo(
    () => isCommitMessageSaved(msg, commitTemplates, templateCtx),
    [msg, commitTemplates, templateCtx],
  );
  useEffect(() => {
    if (templatesOpen && commitFocusFrame.current) {
      cancelAnimationFrame(commitFocusFrame.current);
      commitFocusFrame.current = 0;
    }
  }, [templatesOpen]);
  useEffect(() => () => {
    if (commitFocusFrame.current) cancelAnimationFrame(commitFocusFrame.current);
  }, []);
  function selectCommitTemplate(template: CommitTemplate) {
    const next = applyCommitTemplate(msg, template, commitTemplates, templateCtx);
    draftRevision.current++;
    setMsg(next);
    setSlashDismissed(false);
    setSlashIndex(0);
    if (commitFocusFrame.current) cancelAnimationFrame(commitFocusFrame.current);
    commitFocusFrame.current = requestAnimationFrame(() => {
      commitFocusFrame.current = 0;
      const el = commitInputRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(next.length, next.length);
    });
  }
  const [scope, setScope] = useChangeScope(ws);
  const [collapsed, setCollapsed] = usePanelMemory<string[]>("sections", ws, []);
  const toggleSection = (key: string) =>
    setCollapsed(
      collapsed.includes(key) ? collapsed.filter((section) => section !== key) : [...collapsed, key],
    );
  const history = useQuery({
    queryKey: ["scm", ws, "history", s?.head, base],
    enabled: !!s && baseReady,
    queryFn: ({ signal }) => api<GitHistory>("git/history", { repo, workspaceId: ws, base }, signal),
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === ws && previousQuery.queryKey[4] === base ? previous : undefined,
  });
  const branchEntity = base && history.data?.branch ? "diff:branch:" + base : "";
  const branchFiles = useQuery({
    queryKey: ["scm", ws, "scope-files", branchEntity, s?.head],
    enabled: !!branchEntity,
    queryFn: ({ signal }) =>
      api<FileEntry[]>("diff/files", { workspaceId: ws, entityId: branchEntity }, signal),
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === ws && previousQuery.queryKey[3] === branchEntity ? previous : undefined,
  });
  const commitEntity = scope.kind === "commit" ? "diff:commit:" + scope.commit.id : "";
  const commitFiles = useQuery({
    queryKey: ["scm", ws, "scope-files", commitEntity],
    enabled: !!commitEntity,
    queryFn: ({ signal }) =>
      api<FileEntry[]>("diff/files", { workspaceId: ws, entityId: commitEntity }, signal),
  });
  const { changes, stagedChanges, conflicts, isConflict } = useMemo(() => {
    const isConflict = (file: GitFile) =>
      file.status === "U" || Object.hasOwn(s?.conflictFiles ?? {}, file.path);
    const conflicts = new Map<string, GitFile>();
    const normal = (file: GitFile) => {
      if (!isConflict(file)) return true;
      conflicts.set(file.path, file);
      return false;
    };
    const stagedChanges = s?.staged.filter(normal) ?? [];
    const changes = s?.unstaged.filter(normal) ?? [];
    return { changes, stagedChanges, conflicts: [...conflicts.values()], isConflict };
  }, [s]);
  const countGroups = useMemo(() => {
    const groups = new Map<string, string[]>();
    if (!s?.deferredCounts) return groups;
    let group: string[] = [];
    for (const file of changes) {
      if (file.status !== "?") continue;
      if (group.length === 32) group = [];
      group.push(file.path);
      groups.set(file.path, group);
    }
    return groups;
  }, [changes, s?.deferredCounts]);
  const filtered = useMemo(() => {
    const select = (files: GitFile[] = []) => filterQuery
      ? files.filter((file) => file.path.toLowerCase().includes(filterQuery))
      : files;
    return {
      staged: select(stagedChanges),
      conflicts: select(conflicts),
      changes: select(changes),
      branch: select(branchFiles.data),
      commit: select(commitFiles.data),
    };
  }, [filterQuery, changes, stagedChanges, conflicts, branchFiles.data, commitFiles.data]);
  const { uncommittedFiles, allFiles } = useMemo(() => {
    const paths = new Set<string>();
    for (const file of s?.staged ?? []) paths.add(file.path);
    for (const file of s?.unstaged ?? []) paths.add(file.path);
    const hiddenFiles = s?.hiddenFiles ?? 0;
    const uncommittedFiles = paths.size + hiddenFiles;
    if (branchEntity) {
      for (const file of branchFiles.data ?? []) paths.add(file.path);
    }
    return { uncommittedFiles, allFiles: paths.size + hiddenFiles };
  }, [s?.staged, s?.unstaged, s?.hiddenFiles, branchEntity, branchFiles.data]);
  const { canDiscard, onlyUntracked } = useMemo(() => {
    let canDiscard = false;
    for (const file of changes) {
      if (file.submodule) continue;
      canDiscard = true;
      if (file.status !== "?") return { canDiscard, onlyUntracked: false };
    }
    return { canDiscard, onlyUntracked: true };
  }, [changes]);
  const noteCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const note of reviewNotes.data ?? []) counts.set(note.path, (counts.get(note.path) ?? 0) + 1);
    return counts;
  }, [reviewNotes.data]);
  const branchRefresh = useRefresh(refresh);
  usePanelScroll(scrollElement, filterQuery ? "" : "git:" + ws + ":" + (commitEntity || scope.kind) + (tree ? ":tree" : ":list"), !!s);
  const reading = !!git.error && "code" in git.error && git.error.code === "git_checkout_changed";
  if (!s || (git.error && !reading))
    return git.error ? (
      <div className="rs-banner error">
        <span role="alert" className="rs-error-summary">
          {translate(message(git.error))}
        </span>
        <div className="rs-line">
          <RefreshButton variant="ghost" size="xs" className="rs-btn" pending={git.isFetching} onRefresh={() => git.refetch()}>
            {translate("Retry")}
          </RefreshButton>
        </div>
      </div>
    ) : (
      <div aria-busy="true" aria-label={translate("Source Control")}><SkeletonRows rows={6} icon trailing className="px-4" rowClassName="h-7 py-0" /></div>
    );
  const state = s;
  const hiddenStaged = stagedChanges.length - filtered.staged.length;
  const stagedSummary = translate("Staged: {{total}} · Hidden by filter: {{hidden}}", {
    total: stagedChanges.length,
    hidden: hiddenStaged,
  });
  const expected = (g: GitState = state) => ({
    expectedHead: g.head,
    expectedBranch: g.branch,
    expectedIndex: g.indexTree,
  });
  function filterBases(query: string) {
    if (baseList.current) baseList.current.scrollTop = 0;
    setBaseQuery(query);
    setBaseLimit(BASE_PAGE_SIZE);
  }
  function openBasePicker() {
    filterBases("");
    setBasePicker(true);
    void choices.refetch();
  }
  async function selectBase(ref: string) {
    if (!project || busy) return;
    await run("Change base ref", async () => {
      if (worktreeBase) {
        const updated = await updateWorkspace(ws, { comparisonBaseRef: ref });
        useWorkspacesStore.setState((s) => ({ byId: { ...s.byId, [updated.id]: updated } }));
      } else {
        const updated = await updateProject(project.id, { comparisonBaseRef: ref });
        useProjectsStore.setState((s) => ({ byId: { ...s.byId, [updated.id]: updated } }));
      }
      setScope({ kind: "all" });
      setBasePicker(false);
    });
  }
  const remote = state.preferredRemote || state.upstreamRemote || (state.remotes.length === 1 ? state.remotes[0] : "");
  const trackingRemotes = state.trackingRemotes ?? [];
  const canPush = !!state.branch && !!state.remoteURLs[remote]?.length;
  const canPull = !!state.branch && !!state.head && !!state.upstreamBranch && !state.upstreamGone;
  const canSync = canPull && canPush && remote === state.upstreamRemote;
  const trackLabel = (name: string) =>
    translate("Track {{ref}}", { ref: name + "/" + state.branch });
  const publishLabel = (name: string) => {
    const branch = (name === state.upstreamRemote && state.upstreamBranch) || state.branch;
    return translate("Publish to {{ref}}", { ref: name + "/" + branch });
  };
  const comparisonRemote = state.remotes
    .filter((remote) => base.startsWith(remote + "/"))
    .sort((a, b) => b.length - a.length)[0];
  const primary = primaryAction(state);
  const primaryLabel = primary === "Track Branch"
    ? trackingRemotes.length === 1 ? trackLabel(trackingRemotes[0]) : translate("Choose upstream")
    : primary === "Publish Branch" && !remote && state.remotes.length
      ? translate("Choose a remote")
      : translate(primary);
  const PrimaryIcon = {
    "Stage Files": Plus,
    Commit: Check,
    Sync: ArrowDownUp,
    Push: ArrowUp,
    "Publish Branch": CloudUpload,
    "Track Branch": GitBranch,
    Fetch: ArrowDownUp,
    Pull: null,
  }[primary];
  const rebasing = operation.data === "rebase";
  async function refresh() {
    void invalidateRepoQueries(repo);
    await client.invalidateQueries({ queryKey: ["scm", ws] });
  }
  function refreshAfterPush() {
    void client.invalidateQueries({ queryKey: ["task-status"] });
    void client.invalidateQueries({ queryKey: queryKeys.gitState(repo) });
    void client.invalidateQueries({ queryKey: ["scm", ws] });
  }
  function optimisticPush(g: GitState, pushedRemote = remote, pushedDestination = g.upstreamBranch || g.branch) {
    client.setQueryData<GitState>(queryKeys.gitState(repo), (prev) => {
      if (!prev || prev.head !== state.head || prev.branch !== state.branch) return prev;
      if (prev.upstreamRemote && prev.upstreamRemote !== pushedRemote) return prev;
      return {
        ...prev,
        head: g.head,
        staged: g.head !== prev.head ? [] : prev.staged,
        ahead: 0,
        behind: prev.behind ?? 0,
        rewriteLease: undefined,
        trackingRemotes: undefined,
        upstreamGone: false,
        upstreamRemote: prev.upstreamRemote || pushedRemote || "",
        upstreamBranch: prev.upstreamBranch || pushedDestination || "",
      };
    });
  }
  async function run(label: string, fn: () => Promise<unknown>, after: "blocking" | "background" | "push" = "blocking") {
    if (busy) return;
    setBusy(label);
    fail("");
    try {
      await fn();
    } catch (e) {
      fail(e);
    } finally {
      try {
        if (after === "blocking") {
          await refresh();
        } else if (after === "push") {
          refreshAfterPush();
        } else {
          void refresh();
        }
      } catch {
      } finally {
        setBusy("");
      }
    }
  }
  const push = (g: GitState, target = remote) =>
    post("push", {
      ...expected(g),
      remote: target,
      destination: (target === g.upstreamRemote && g.upstreamBranch) || g.branch,
      expectedRemoteURLs: g.remoteURLs[target],
    });
  const upstreamTarget = {
    remote: state.upstreamRemote,
    destination: state.upstreamBranch,
    remoteURL: state.fetchURLs?.[state.upstreamRemote],
    expectedRemoteURLs: state.remoteURLs[state.upstreamRemote],
  };
  async function commit(
    kind: "Commit" | "Amend" | "Commit & Push" | "Commit & Sync",
    identity?: { authorName: string; authorEmail: string },
    snapshot = expected(),
  ) {
    if (!msg.trim() && kind !== "Amend") {
      fail(translate("Enter a commit message"));
      return;
    }
    if (conflicts.length || (!state.staged.length && kind !== "Amend")) {
      fail(conflicts.length ? translate("Resolve conflicts before committing") : translate("Stage at least one file to commit"));
      return;
    }
    const submittedRevision = draftRevision.current;
    if (hiddenStaged && !(await confirmAction({
      title: translate("Include hidden staged files?"),
      description: stagedSummary + "\n" + translate("The commit will include all staged files."),
      confirmLabel: translate(kind),
    }))) return;
    const pushingAfter =
      kind === "Commit & Push" ||
      (kind === "Commit" && prefs.pushAfter && canPush);
    await run(
      kind,
      async () => {
        let committedHead = "";
        try {
          const committed = await post<{ message?: string; head?: string }>(
            kind === "Amend" ? "amend" : "commit",
            {
              ...snapshot,
              message: msg,
              ...(identity ? { authorName: identity.authorName, authorEmail: identity.authorEmail } : {}),
            },
          );
          committedHead = committed?.head ?? "";
          if (committedHead) followCommittedFiles(ws, state, committedHead);
          if (submittedRevision === draftRevision.current) setMsg("");
          setIdentityPending(null);
          setAuthorName("");
          setAuthorEmail("");
        } catch (e) {
          if (errorCodeOf(e) === "git_identity_required") {
            setIdentityPending(kind);
          }
          throw new ScmStepError(e, { allowHookFix: true });
        }
        try {
          if (kind === "Commit & Sync") {
            await post("sync", {
              ...expected(),
              expectedHead: committedHead,
              ...upstreamTarget,
            });
          } else if (pushingAfter) {
            const nextState = committedHead ? { ...state, head: committedHead } : await post<GitState>("state");
            await push(nextState);
            optimisticPush(nextState);
          }
        } catch (pushErr) {
          const shortHead = committedHead ? committedHead.slice(0, 7) : "";
          const summary =
            kind === "Commit & Sync"
              ? shortHead
                ? translate("Committed {{v0}}, but sync failed", { v0: shortHead })
                : translate("Committed, but sync failed")
              : shortHead
                ? translate("Committed {{v0}}, but push failed", { v0: shortHead })
                : translate("Committed, but push failed");
          throw new ScmStepError(pushErr, { allowHookFix: false, overrideSummary: summary });
        }
      },
      pushingAfter ? "background" : "blocking",
    );
  }
  function changePaths(files: GitFile[], unstage: boolean) {
    return post(unstage ? "unstage-all" : "stage-all", {
      ...expected(),
      paths: files.map((file) => file.path),
    });
  }
  async function prepareDiscard(files: GitFile[]) {
    const targets = files.filter((file) => !file.submodule);
    if (!targets.length) return;
    await run("Review discard", async () => {
      const discards = targets.map((file) => file.path);
      const untracked = targets.length > 0 && targets.every((file) => file.status === "?");
      const snapshot = expected();
      const hash = await post<string>("discard-selection", {
        ...snapshot,
        paths: discards,
        action: "preview",
      });
      ask({ action: "Discard", discards, hash, snapshot, untracked });
    });
  }
  async function act(a: string, path = "") {
    if ((a === "Stage" || a === "Keep deletion") && Object.hasOwn(state.conflictFiles ?? {}, path) && hasUnsavedPath(ws, path))
      return fail(translate("Save the file before resolving this conflict"));
    switch (a) {
      case "Commit":
      case "Commit & Push":
      case "Commit & Sync":
        return commit(a);
      case "Amend":
        return ask({ action: "Amend", snapshot: expected() });
      case "Unstage all":
        return run(a, () => post("unstage-all", expected()));
      case "Stage Files":
        return run(a, () => post("stage-all", expected()));
      case "Stage":
      case "Unstage":
        return run(a, () => stageOrUnstageFile({ repo, path, unstage: a === "Unstage", gitState: state }));
      case "Keep deletion":
        return run(a, async () => {
          const snapshot = expected();
          const hash = await post<string>("conflict-deletion", { ...snapshot, path, action: "preview" });
          ask({ action: a, path, hash, snapshot });
        });
      case "Discard":
        return run(a, async () => {
          const preview = await post<{ hash: string }>("preview", { ...expected(), path, mode: "unstaged" });
          const untracked = changes.some((file) => file.path === path && file.status === "?");
          ask({ action: "Discard", path, hash: preview.hash, snapshot: expected(), untracked });
        });
      case "Fetch":
        return run(a, () => post("fetch", path ? { remote: path } : {}));
      case "Rebase":
        return ask({
          action: a,
          path: base,
          snapshot: {
            ...expected(),
            remote: comparisonRemote,
            remoteURL: comparisonRemote && state.fetchURLs?.[comparisonRemote],
          },
        });
      case "Pull":
      case "Fast-forward":
      case "Sync":
        return run(a, () =>
          post(a.toLowerCase(), {
            ...expected(),
            ...upstreamTarget,
          }),
        );
      case "Force push with lease":
        return ask({
          action: a,
          hash: state.rewriteLease,
          snapshot: { ...expected(), ...upstreamTarget },
        });
      case "Track Branch": {
        const target = path || (trackingRemotes.length === 1 ? trackingRemotes[0] : "");
        if (!target) return setActionsOpen(true);
        return run(a, () => post("track", {
          ...expected(),
          remote: target,
          remoteURL: state.fetchURLs?.[target],
          destination: state.branch,
        }));
      }
      case "Push":
      case "Publish Branch": {
        const target = path || remote;
        if (!target) return setActionsOpen(true);
        return run(a, async () => {
          await push(state, target);
          optimisticPush(state, target);
        }, "push");
      }
      case "Abort":
        return ask({ action: "Abort", operation: operation.data });
      case "Skip":
        return ask({ action: "Skip", operation: operation.data, snapshot: expected() });
      case "Continue":
        return run(a, () => post("operation/continue", { action: operation.data }));
      case "Generate with AI":
        return run(a, async () => {
          const revision = draftRevision.current;
          const generated = await post<string>("agent-action", { action: "generate" });
          if (revision === draftRevision.current) setMsg(generated);
        });
      case "Resolve":
        if (conflicts.length) {
          const target = conflicts[0].path;
          return run(a, () => openSidebarTab(ws, "diff", fileDiffEntity("diff:unstaged", target), target.split("/").pop()!));
        }
        return;
      case "Resolve with agent":
      case "Fix with AI": {
        const hookErrorText = [error?.summary, error?.detail].filter(Boolean).join("\n");
        return run(a, () =>
          post("agent-action", {
            action: "fix",
            prompt:
              a === "Resolve with agent"
                ? "Resolve the current Git conflicts in this workspace."
                : "Fix this failed commit hook.\n" +
                  hookErrorText +
                  "\nMessage: " +
                  msg +
                  "\nStaged files: " +
                  state.staged.map((f) => f.path).join("\n"),
          }),
        );
      }
    }
  }
  async function confirmed() {
    if (!confirm || busy) return;
    const { action, path, hash } = confirm;
    ask(null);
    if (action === "Discard")
      await run(action, async () => {
        if (confirm.discards) {
          const token = await post<string>("discard-selection", {
            ...confirm.snapshot,
            paths: confirm.discards,
            hash,
            action: "discard",
          });
          offerDiscardUndo(repo, ws, token, confirm.discards.length);
        } else {
          offerDiscardUndo(repo, ws, await post<string>("discard-file", { ...confirm.snapshot, path, hash }));
        }
      });
    if (action === "Keep deletion")
      await run(action, () =>
        post("conflict-deletion", { ...confirm.snapshot, action: "resolve", path, hash }),
      );
    if (action === "Amend") await commit("Amend", undefined, confirm.snapshot);
    if (action === "Rebase" && path && confirm.snapshot)
      await run(action, () => post("rebase", { ...confirm.snapshot, base: path }));
    if (action === "Abort") ask({ ...confirm, action: "Confirm abort" });
    if (action === "Confirm abort")
      await run("Abort", () => post("operation/abort", { action: confirm.operation }));
    if (action === "Skip")
      await run(action, () => post("operation/skip", { ...confirm.snapshot, action: confirm.operation }));
    if (action === "Force push with lease" && hash && confirm.snapshot)
      await run(action, () => post("force-with-lease", { ...confirm.snapshot, hash }));
  }
  async function checkout(name: string, create: boolean) {
    await run(create ? "Create branch" : "Checkout", () =>
      post("checkout", { ...expected(), branchName: name, action: create ? "create" : "switch" }),
    );
    pick(false);
    branchName("");
  }

  const breakdown = stats.data ?? {};
  const totals = Object.values(breakdown).reduce(
    (a, b) => ({ added: a.added + b.added, deleted: a.deleted + b.deleted }),
    { added: 0, deleted: 0 },
  );
  const churn = totals.added + totals.deleted;
  const share = (k: string) => percent((breakdown[k]?.added ?? 0) + (breakdown[k]?.deleted ?? 0), churn);
  function primaryHint() {
    if (busy) return;
    if (primary === "Stage Files" && filterQuery) return translate("Clear the file filter to stage all files");
    if (primary === "Commit") {
      if (conflicts.length) return translate("Resolve conflicts before committing");
      if (!msg.trim()) return translate("Enter a commit message");
    }
    if (primary === "Fetch" && !state.fetchURLs?.[state.upstreamRemote])
      return translate("Choose a configured Git remote");
    if (primary === "Track Branch" && trackingRemotes.length === 1 && !state.fetchURLs?.[trackingRemotes[0]])
      return translate("Choose a configured Git remote");
    if (primary === "Publish Branch") {
      if (!state.remotes.length) return translate("Add a Git remote before publishing");
      if (!state.branch) return translate("Check out a branch before publishing");
      if (!state.head) return translate("Create a commit before publishing");
      if (remote && !canPush) return translate("Choose a configured Git remote");
    }
    if (primary === "Push") {
      if (remote === ".") return translate("This branch tracks a local branch");
      if (!state.remotes.length) return translate("Add a Git remote before pushing");
      if (!state.branch) return translate("Check out a branch before pushing");
      if (!state.head) return translate("Create a commit before pushing");
      if (!canPush) return translate("Choose a configured Git remote");
      if (remote === state.upstreamRemote && state.ahead === 0 && !state.rewriteLease)
        return translate("No local commits to push");
    }
    if (primary === "Pull" || primary === "Sync") {
      if (!state.branch) return translate("Check out a branch before pulling");
      if (!state.upstreamBranch) return translate("No upstream branch configured");
    }
  }
  const disabledPrimaryReason = primaryHint();
  const disabledPrimary = !!busy || !!disabledPrimaryReason;
  const scopeFiles =
    scope.kind === "all"
      ? allFiles
      : scope.kind === "uncommitted"
        ? uncommittedFiles
        : commitFiles.data?.length;
  const showComposer =
    scope.kind !== "all" || !history.data || !!allFiles || (branchEntity && !branchFiles.data);
  const canWriteMessage = state.staged.length > 0 || confirm?.action === "Amend";
  const showScopes = detailed || filterOpen || scope.kind !== "all";
  function toggleTree() {
    setTree(!tree);
    try {
      localStorage.setItem("soviff.scm.tree", String(!tree));
    } catch {}
  }
  const groups = (
    prefs.sourceControlGroupOrder === "staged-first"
      ? ["Conflicts", "Staged Changes", "Changes"]
      : ["Conflicts", "Changes", "Staged Changes"]
  ) as ("Conflicts" | "Changes" | "Staged Changes")[];

  const fileRow = (f: GitFile, entity: string, staged?: boolean) => {
    if (f.submodule && staged !== undefined && !isConflict(f))
      return (
        <SubmoduleRow
          ws={ws}
          repo={repo}
          file={f}
          tree={tree}
          staged={staged}
          busy={!!busy}
          onStage={() => void run("Update submodule", () => changePaths([f], staged))}
          onReveal={onReveal}
          onError={fail}
        />
      );
    const slash = f.path.lastIndexOf("/");
    const name = slash < 0 ? f.path : f.path.slice(slash + 1);
    const dir = slash < 0 ? "" : f.path.slice(0, slash);
    const fileId = fileDiffEntity(entity, f.path);
    const combined = navigation && (activeTab?.entityId === entity ||
      (activeTab?.entityId === "diff:working" && staged !== undefined)) ? navigation : undefined;
    const current =
      combined?.path === f.path ||
      activeTab?.entityId === fileId ||
      (activeTab?.contentType === "editor" &&
        activeTab.entityId === f.path &&
        (staged === false || (staged === true && !state.unstaged.some((other) => other.path === f.path))));
    const open = (preview: boolean, event?: MouseEvent) => {
      const split =
        !!event && (event.altKey || event.shiftKey || (osPlatform === "mac" ? event.metaKey : event.ctrlKey));
      intent.cancel();
      if (preview && !split && !isConflict(f) && combined?.reveal(f.path)) return;
      void openSidebarTab(ws, "diff", fileId, name, !split && preview, split, undefined, split).catch((e) =>
        fail(message(e)),
      );
    };
    const noteCount = noteCounts.get(f.path);
    const prepare = () => {
      if (!combined && !f.binary && (f.added ?? 0) + (f.deleted ?? 0) < 3000) intent.prepare(f.path, entity, f.previousPath);
    };
    const conflict = staged === false ? state.conflictFiles?.[f.path] : undefined;
    const resolvesDeletion = conflict?.missing || conflict?.kind === "UD" || conflict?.kind === "DU";
    const deleted = f.status === "D" || !!conflict?.missing;
    const untracked = f.status === "?";
    const countGroup = untracked && staged === false && countGroups.get(f.path);
    return (
      <ChangedFileMenu
        workspaceId={ws}
        repo={repo}
        path={f.path}
        deleted={deleted}
        untracked={untracked}
        onView={() => open(false)}
        onReveal={onReveal}
        onDiscard={!busy && staged === false && !isConflict(f) ? () => void act("Discard", f.path) : undefined}
        onResolve={
          !busy && staged === false && isConflict(f) && !conflict?.missing
            ? () => void act("Stage", f.path)
            : undefined
        }
        keepFile={resolvesDeletion}
        onKeepDeletion={!busy && resolvesDeletion ? () => void act("Keep deletion", f.path) : undefined}
        onError={fail}
      >
        <div
          className="rs-row scm-file"
          data-file={f.path}
          onPointerEnter={prepare}
          onPointerLeave={intent.cancel}
          onFocus={prepare}
          onBlur={intent.cancel}
          data-current={current || undefined}
          draggable={!deleted}
          onDragStart={(event) => {
            event.dataTransfer.setData("text/plain", repo + "/" + f.path);
            event.dataTransfer.setData("application/x-soviff-path", f.path);
            event.dataTransfer.effectAllowed = "copy";
          }}
          onClick={(event) => {
            if (!(event.target as Element).closest(".rs-actions") && event.detail < 2) open(true, event);
          }}
          onDoubleClick={(event) => {
            if (
              !(event.target as Element).closest(".rs-actions") &&
              !event.altKey &&
              !event.shiftKey &&
              !event.metaKey &&
              !event.ctrlKey
            )
              open(false);
          }}
        >
          <ChangeFileIcon path={f.path} status={f.status} tree={tree} />
          <button className="rs-path" aria-label={f.path} aria-current={current ? "location" : undefined}>
            {name}
            {!tree && dir && <span className="rs-dir">{dir}</span>}
          </button>
          {conflict && (
            <span className="rs-dir">
              {translate(
                (
                  {
                    UU: "both modified",
                    AA: "both added",
                    DD: "both deleted",
                    UD: "deleted by them",
                    DU: "deleted by us",
                    AU: "added by us",
                    UA: "added by them",
                  } as Record<string, string>
                )[conflict.kind] ?? "",
              )}
            </span>
          )}
          {noteCount && (
            <span
              className="scm-note-count"
              aria-label={t("{{count}} review notes", "{{count}} review notes", {
                count: noteCount,
                defaultValue_one: "{{count}} review note",
              })}
            >
              <MessageSquare />
              {noteCount}
            </span>
          )}
          {(countGroup || f.added || f.deleted) && (
            <span className="rs-num">
              {countGroup ? <UntrackedCount ws={ws} path={f.path} paths={countGroup} /> : !!f.added && <span className="add">+{f.added}</span>}
              {!!f.deleted && <span className="del">−{f.deleted}</span>}
            </span>
          )}
          <span className="rs-st" data-s={f.status}>
            {f.status === "?" ? translate("U") : f.status}
          </span>
          <span className="rs-actions">
            <Hint label={translate("Open file")}>
              <button
                aria-label={translate("Open ") + f.path}
                disabled={deleted}
                onClick={() => void openSidebarTab(ws, "editor", f.path, name)}
              >
                <File />
              </button>
            </Hint>
            {staged === false && !isConflict(f) && (
              <Hint
                label={
                  untracked
                    ? translate("Delete untracked file")
                    : f.status === "D"
                      ? translate("Restore file")
                      : translate("Discard changes")
                }
              >
                <button
                  aria-label={
                    (untracked
                      ? translate("Delete ")
                      : f.status === "D"
                        ? translate("Restore ")
                        : translate("Discard ")) + f.path
                  }
                  disabled={!!busy}
                  onClick={() => void act("Discard", f.path)}
                >
                  {untracked ? <Trash2 /> : <Undo2 />}
                </button>
              </Hint>
            )}
            {conflict && resolvesDeletion && (
              <Hint label={translate("Keep deletion")}>
                <button
                  aria-label={translate("Keep deletion of ") + f.path}
                  disabled={!!busy}
                  onClick={() => void act("Keep deletion", f.path)}
                >
                  <Trash2 />
                </button>
              </Hint>
            )}
            {staged !== undefined && !conflict?.missing && (
              <Hint
                label={
                  conflict
                    ? resolvesDeletion
                      ? translate("Keep file")
                      : translate("Mark as resolved")
                    : staged
                      ? translate("Unstage")
                      : translate("Stage")
                }
              >
                <button
                  aria-label={
                    (conflict
                      ? resolvesDeletion
                        ? translate("Keep file ")
                        : translate("Mark as resolved ")
                      : staged
                        ? translate("Unstage ")
                        : translate("Stage ")) + f.path
                  }
                  disabled={!!busy}
                  onClick={() => void act(staged ? "Unstage" : "Stage", f.path)}
                >
                  {conflict ? <Check /> : staged ? <Minus /> : <Plus />}
                </button>
              </Hint>
            )}
          </span>
        </div>
      </ChangedFileMenu>
    );
  };

  const branchPicker = (
    <Popover
      open={picker}
      onOpenChange={(open) => {
        pick(open);
        branchName("");
      }}
    >
      <Hint label={state.branch || undefined}>
        <PopoverTrigger asChild>
          <button
            className="scm-branch"
            aria-label={translate("Switch branch: ") + (state.branch || translate("Detached HEAD"))}
          >
            <GitBranch />
            <span>{state.branch || translate("Detached HEAD")}</span>
            <ChevronDown />
          </button>
        </PopoverTrigger>
      </Hint>
      <PopoverContent align="start" collisionPadding={8} tone="menu" className="scm-branches p-0" style={{ width: branchMenuWidth }}>
        <Command density="menu" shouldFilter={false}>
          <CommandInput
            variant="menu"
            iconClassName="block size-3.5 mr-1.5"
            aria-label={translate("Branch name")}
            placeholder={translate("Search branches")}
            value={branch}
            onValueChange={branchName}
          />
          <CommandList className="max-h-60 p-1">
            {branches.data
              ?.filter((b) => b.toLowerCase().includes(branch.trim().toLowerCase()))
              .map((b) => (
                <CommandItem
                  key={b}
                  value={b}
                  disabled={!!busy}
                  onSelect={() => {
                    if (b === state.branch) pick(false);
                    else void checkout(b, false);
                  }}
                >
                  <GitBranch className="size-3.5" />
                  <span className="truncate">{b}</span>
                  {b === state.branch && <Check className="ml-auto size-3.5" />}
                </CommandItem>
              ))}
            {branches.data && branch.trim() && !branches.data.includes(branch.trim()) && (
              <CommandItem
                value={"create:" + branch.trim()}
                disabled={!!busy}
                onSelect={() => void checkout(branch.trim(), true)}
              >
                <Plus className="size-3.5" /><span className="truncate">{translate("Create branch ")}{branch.trim()}</span>
              </CommandItem>
            )}
            {branches.error && (
              <div className="p-2 text-xs text-destructive" role="alert">
                {message(branches.error)}{" "}
                <RefreshButton variant="ghost" size="xs" className="underline" pending={branches.isFetching} onRefresh={() => branches.refetch()}>
                  {translate("Retry")}
                </RefreshButton>
              </div>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
  const scopeBar = (
    <ChangeScopeBar
      compact={!showScopes}
      base={base}
      changeBase={openBasePicker}
      scope={scope}
      onScopeChange={setScope}
      count={scopeFiles}
      countTitle={scopeFiles !== undefined ? fileCount(scopeFiles) : undefined}
      allDetail={allScopeDetail(allFiles, history.data?.ahead ?? 0)}
      uncommittedDetail={uncommittedScopeDetail(uncommittedFiles)}
      history={history.data}
      historyError={history.error ? message(history.error) : undefined}
      onOpenGitGraph={() => void openSidebarTab(ws, "git-graph", "graph", "Git Graph")}
      onRetry={() => void history.refetch()}
      filterRow={
        filterOpen && (
          <div className="scm-filter flex min-w-0 flex-1 items-center gap-1.5">
            <Search className="size-3.5 text-muted-foreground" />
            <input
              autoFocus
              aria-label={translate("Filter files")}
              placeholder={translate("Filter files…")}
              className="h-6 min-w-0 flex-1 outline-none"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") closeFileFilter();
              }}
            />
            <button aria-label={translate("Clear file filter")} onClick={() => closeFileFilter(true)}>
              <X size={12} />
            </button>
          </div>
        )
      }
    />
  );
  return (
    <div
      className="scm-panel"
      data-detailed={detailed || undefined}
      data-tree={tree || undefined}
      onKeyDown={(e) => {
        if (
          scope.kind !== "commit" &&
          !operation.data &&
          !conflicts.length &&
          !confirm &&
          !basePicker &&
          !identityPending &&
          showComposer &&
          (e.metaKey || e.ctrlKey) &&
          e.key === "/"
        ) {
          e.preventDefault();
          e.stopPropagation();
          setTemplateView({ mode: "list" });
          setTemplatesOpen((open) => !open);
          return;
        }
        if (
          scope.kind !== "commit" &&
          !operation.data &&
          !confirm &&
          !basePicker &&
          !identityPending &&
          !(e.target instanceof HTMLInputElement) &&
          primary === "Commit" &&
          !disabledPrimary &&
          (e.metaKey || e.ctrlKey) &&
          e.key === "Enter"
        ) {
          e.preventDefault();
          e.stopPropagation();
          void act("Commit");
        }
      }}
    >
      <header className="explorer-toolbar">
        {detailed ? <b>{translate("Source Control")}</b> : <>
          {!operation.data && branchPicker}
          <span className="grow" />
          {!showScopes && scopeBar}
        </>}
        {detailed && (
          <button type="button" aria-label={translate("Open Git Graph")} onClick={() => void openSidebarTab(ws, "git-graph", "graph", "Git Graph")}><GitGraph /></button>
        )}
        <Hint label={translate("Refresh branch compare")}>
          <button type="button" aria-label={translate("Refresh branch compare")} aria-busy={branchRefresh.refreshing} disabled={branchRefresh.refreshing} onClick={() => void branchRefresh.refresh()}><RefreshIcon busy={branchRefresh.refreshing} /></button>
        </Hint>
        <Hint label={translate("Filter files by name")}>
          <button
            type="button"
            ref={filterButton}
            aria-label={filterQuery ? translate("Filter: ") + filter : translate("Filter files by name")}
            data-filtered={filterQuery ? true : undefined}
            aria-expanded={filterOpen}
            onClick={() => filterOpen ? closeFileFilter(true) : setFilterOpen(true)}
          >
            <Search />
          </button>
        </Hint>
        <Hint label={tree ? translate("View as list") : translate("View as tree")}>
          <button
            type="button"
            aria-label={tree ? translate("View as list") : translate("View as tree")}
            onClick={toggleTree}
          >
            {tree ? <List /> : <ListTree />}
          </button>
        </Hint>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={translate("More source control actions")}
            >
              <MoreHorizontal />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" density="compact" className="scm-menu" onCloseAutoFocus={(event) => {
            if (filterOpen) event.preventDefault();
          }}>
            <DropdownMenuCheckboxItem checked={detailed} onCheckedChange={v => setDetailMode(v ? "expanded" : "")}>
              {translate("Git details")}
            </DropdownMenuCheckboxItem>
            {!detailed && <>
              <DropdownMenuItem onSelect={() => void openSidebarTab(ws, "git-graph", "graph", "Git Graph")}>
                <GitGraph />{translate("Open Git Graph")}
              </DropdownMenuItem>
            </>}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={openBasePicker}>
              <Settings2 />{translate("Change Base Ref…")}</DropdownMenuItem>
            {!!reviewNotes.data?.length && (
              <DropdownMenuItem onSelect={() => setShowNotes(true)}>{translate("Notes (")}{reviewNotes.data.length})
              </DropdownMenuItem>
            )}
            {workspace?.parentId && (
              <DropdownMenuItem
                onSelect={() =>
                  void run("Remove from parent", () => api("workspace/detach-parent", { id: ws }))
                }
              >
                {translate("Remove from parent")}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      {showStats && (
        <div
          className="scm-header"
          role="group"
          aria-label={(state.branch || translate("Detached HEAD")) + " → " + base}
        >
          <div className="scm-head-row">
            {branchPicker}
            <button className="scm-base" onClick={openBasePicker} aria-label={translate("Compare to ") + base}>
              <span>{base}</span><ChevronDown />
            </button>
          </div>
          <div className="scm-status-line">
            {review ? (
              <div className="rs-line">
                <span
                  className={"rs-chip " + (review.state === "merged" ? "" : review.isDraft ? "" : "green")}
                >
                  {(review.provider === "GitLab" ? "!" : "#") + review.number}{" "}
                  {review.isDraft ? translate("Draft") : t("review.state." + review.state.toLowerCase(), review.state.charAt(0).toUpperCase() + review.state.slice(1))}
                </span>
                <span className="grow rs-dim">
                  {review.checks.passed + review.checks.failed + review.checks.pending > 0
                    ? review.checks.passed +
                      "/" +
                      (review.checks.passed + review.checks.failed + review.checks.pending) +
                      translate(" checks")
                    : ""}
                </span>
                {review.url && (
                  <Hint label={openReviewLabel}>
                    <a
                      className="rs-icon"
                      aria-label={openReviewLabel}
                      href={review.url}
                      target="_blank"
                      rel="noreferrer"
                    >
                      <ExternalLink />
                    </a>
                  </Hint>
                )}
              </div>
            ) : (
              createReview && (
                <Button size="xs" className="h-6 shrink-0 px-2 text-2xs" onClick={createReview}>
                  {createLabel ? translate(createLabel) : undefined}
                </Button>
              )
            )}
            {!!history.data?.ahead && (
              <Hint
                label={t("{{count}} commits ahead of {{base}}", "{{count}} commits ahead of {{base}}", {
                  count: history.data.ahead,
                  defaultValue_one: "{{count}} commit ahead of {{base}}",
                  base,
                })}
              >
                <span tabIndex={0} aria-label={translate("Ahead of ") + base}>
                  ↑{history.data.ahead}
                </span>
              </Hint>
            )}
            {!!history.data?.behind && (
              <Hint
                label={t("{{count}} commits behind {{base}}", "{{count}} commits behind {{base}}", {
                  count: history.data.behind,
                  defaultValue_one: "{{count}} commit behind {{base}}",
                  base,
                })}
              >
                <span tabIndex={0} aria-label={translate("Behind ") + base}>
                  ↓{history.data.behind}
                </span>
              </Hint>
            )}
            {churn > 0 && (
              <HoverCard openDelay={200}>
                <HoverCardTrigger asChild>
                  <span className="rs-num" aria-label={translate("Code breakdown")} tabIndex={0}>
                    {totals.added > 0 && <span className="add">+{totals.added.toLocaleString(currentLanguage())}</span>}{" "}
                    {totals.deleted > 0 && <span className="del">−{totals.deleted.toLocaleString(currentLanguage())}</span>}
                  </span>
                </HoverCardTrigger>
                <HoverCardContent align="end">
                  <strong>{translate("Code breakdown")}</strong>
                  {Object.entries(breakdown).map(([k, v]) => (
                    <div key={k} className="rs-line">
                      <span className="grow">
                        {translate(k)} · {share(k)}%
                      </span>
                      <span className="rs-num">
                        <span className="add">+{v.added}</span> <span className="del">−{v.deleted}</span>
                      </span>
                    </div>
                  ))}
                </HoverCardContent>
              </HoverCard>
            )}
          </div>
        </div>
      )}
      {reviewNotes.data && reviewNotes.data.length > 0 && (
        <ReviewNotesShelf
          ws={ws}
          notes={reviewNotes.data}
          expanded={showNotes}
          onExpand={setShowNotes}
          onError={fail}
        />
      )}
      <div className="rs-scroll scm-scroll scrollbar-sleek" ref={setScrollElement}>
        {showScopes && <div className="scm-scope-sticky">
          {scopeBar}
        </div>}
        {!showComposer && !filterQuery && (
          <div className="px-4 py-6">
            <div className="text-sm font-medium">{translate("No changes")}</div>
            <div className="mt-1 text-xs text-muted-foreground">
              {state.upstreamGone
                ? translate("{{ref}} is missing locally. Fetch to check the remote.", { ref: upstreamBase })
                : trackingRemotes.length
                  ? translate("This branch has no upstream. Tracking fetches the branch without pushing or merging.")
                  : state.behind && upstreamBase
                    ? t("{{count}} commits behind {{base}}", "{{count}} commits behind {{base}}", {
                        count: state.behind, base: upstreamBase, defaultValue_one: "{{count}} commit behind {{base}}",
                      })
                    : translate("Nothing ahead of ") + base.replace(/^origin\//, "")}
            </div>
          </div>
        )}
        {operation.data && (
          <div className="rs-banner warn" role="status">
            <b>
              {translate("{{operation}} in progress", {
                operation: operation.data === "am"
                  ? "git am"
                  : translate(operation.data.charAt(0).toUpperCase() + operation.data.slice(1)),
              })}
            </b>
            <div className="rs-line">
              {[
                ...(conflicts.length ? ["Resolve"] : []),
                "Continue",
                ...(operation.data === "merge" ? [] : ["Skip"]),
                "Abort",
                ...(rebasing && state.remotes.length ? ["Fetch"] : []),
              ].map((a) => (
                <button
                  key={a}
                  className={"rs-btn" + (a === "Abort" ? " danger" : "")}
                  disabled={!!busy || (a === "Continue" && conflicts.length > 0)}
                  onClick={() => void act(a)}
                >
                  {translate(a)}
                </button>
              ))}
              {!!conflicts.length && (
                <Hint label={translate("Resolve with agent")}>
                  <button className="rs-btn" aria-label={translate("Resolve with agent")} disabled={!!busy} onClick={() => void act("Resolve with agent")}>
                    <Sparkles />
                  </button>
                </Hint>
              )}
            </div>
          </div>
        )}
        {confirm && (
          <div className="rs-banner error" role="alertdialog" aria-label={confirm.action}>
            <b>
              {confirm.action === "Rebase"
                ? translate("Rebase the current branch onto ") + confirm.path + "?"
                : confirm.action === "Discard"
                  ? confirm.untracked
                    ? confirm.discards && confirm.discards.length > 1
                      ? t("Delete {{count}} files?", "Delete {{count}} files?", {
                          count: confirm.discards.length,
                          defaultValue_one: "Delete {{count}} file?",
                        })
                      : translate("Delete untracked file?")
                    : t("Discard changes in {{count}} files?", "Discard changes in {{count}} files?", {
                        count: confirm.discards?.length ?? 1,
                        defaultValue_one: "Discard changes in {{count}} file?",
                      })
                  : confirm.action === "Keep deletion"
                    ? translate("Delete the working file and resolve this conflict?")
                    : confirm.action === "Amend"
                      ? translate("Rewrite the last commit?")
                      : confirm.action === "Force push with lease"
                        ? translate("Replace the remote branch with the rewritten history?")
                        : confirm.action === "Skip"
                          ? translate("Skip this commit? Its changes and your conflict resolution will be discarded.")
                        : confirm.action === "Confirm abort"
                          ? translate("Abort and discard the {{operation}} progress?", {
                              operation: confirm.operation === "am" ? "git am" : translate(confirm.operation || "operation"),
                            })
                          : translate("Abort this {{operation}}?", {
                              operation: confirm.operation === "am" ? "git am" : translate(confirm.operation || "operation"),
                            })}
            </b>
            {confirm.path && confirm.action !== "Rebase" && <span className="rs-dim">{confirm.path}</span>}
            {confirm.discards && (
              <ul className="max-h-32 overflow-auto">
                {confirm.discards.map((path) => (
                  <li key={path}>{path}</li>
                ))}
              </ul>
            )}
            <div className="rs-line">
              <button className="rs-btn danger" disabled={!!busy} onClick={() => void confirmed()}>
                {confirm.action === "Rebase"
                  ? translate("Rebase")
                  : confirm.action === "Discard"
                    ? translate(confirm.untracked ? "Delete" : "Discard")
                    : confirm.action === "Keep deletion"
                      ? translate(confirm.action)
                    : confirm.action === "Amend"
                      ? translate("Amend")
                      : confirm.action === "Abort"
                        ? translate("Abort")
                        : confirm.action === "Skip"
                          ? translate("Skip")
                        : confirm.action === "Confirm abort"
                          ? translate("Confirm abort")
                          : translate("Force push")}
              </button>
              <button className="rs-btn" onClick={() => ask(null)}>{translate("Cancel")}</button>
            </div>
          </div>
        )}
        {error && (
          <div ref={errorRef} className="rs-banner error">
            <div className="rs-error-head">
              <span role="alert" className="rs-error-summary">
                {error.summary}
              </span>
              <button
                type="button"
                className="rs-error-dismiss"
                aria-label={translate("Dismiss error")}
                onClick={() => {
                  fail("");
                  setIdentityPending(null);
                }}
              >
                <X />
              </button>
            </div>
            {error.reason && <span className="rs-error-reason">{error.reason}</span>}
            {error.detail && (error.collapsible ? (
              <details className="rs-error-output">
                <summary>{translate("Git output")}</summary>
                <pre className="rs-error-detail scrollbar-sleek">{error.detail}</pre>
              </details>
            ) : (
              <pre className="rs-error-detail scrollbar-sleek">{error.detail}</pre>
            ))}
            {error.needsIdentity && (
              <form
                className="rs-identity-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void commit(identityPending ?? "Commit", { authorName, authorEmail });
                }}
              >
                <input
                  aria-label={translate("Author name")}
                  placeholder={translate("Author name")}
                  value={authorName}
                  onChange={(e) => setAuthorName(e.target.value)}
                />
                <input
                  aria-label={translate("Author email")}
                  placeholder={translate("Author email")}
                  value={authorEmail}
                  onChange={(e) => setAuthorEmail(e.target.value)}
                />
                <div className="rs-line">
                  <button
                    type="submit"
                    className="rs-btn primary"
                    disabled={!!busy || !authorName.trim() || !authorEmail.trim()}
                  >
                    {translate("Retry Commit")}
                  </button>
                </div>
              </form>
            )}
            {(error.hookFix || error.pushRejected) && (
              <div className="rs-line">
                {error.hookFix && (
                  <button type="button" className="rs-btn" disabled={!!busy} onClick={() => void act("Fix with AI")}>
                    <Sparkles />
                    {translate(" Fix with AI")}
                  </button>
                )}
                {error.pushRejected && (
                  <>
                    {canPull && (
                      <>
                        <button type="button" className="rs-btn" disabled={!!busy} onClick={() => void act("Pull")}>
                          {translate("Pull")}
                        </button>
                        <button type="button" className="rs-btn" disabled={!!busy || !canSync} onClick={() => void act("Sync")}>
                          {translate("Sync")}
                        </button>
                      </>
                    )}
                    {state.remotes.length > 0 && (
                      <button type="button" className="rs-btn" disabled={!!busy} onClick={() => void act("Fetch")}>
                        {translate("Fetch")}
                      </button>
                    )}
                    {state.rewriteLease && (
                      <button
                        type="button"
                        className="rs-btn danger"
                        disabled={!!busy}
                        onClick={() => void act("Force push with lease")}
                      >
                        {translate("Force Push with Lease")}
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        )}
        {basePicker && (
          <Dialog open onOpenChange={setBasePicker}>
            <DialogContent
              size="confirm"
              surface="panel"
              showCloseButton
              className="scm-compare-picker"
              aria-describedby={undefined}
            >
              <DialogTitle size="compact">{translate("Change Base Ref")}</DialogTitle>
              <Command label={translate("Comparison branches")} density="menu" surface="menu" shouldFilter={false} loop>
                <CommandInput
                  variant="menu"
                  autoFocus
                  placeholder={translate("Search branches")}
                  value={baseQuery}
                  onValueChange={filterBases}
                />
                <CommandList
                  ref={baseList}
                  style={{ height: Math.max(2, Math.min(9, choices.data?.refs.length ?? 0)) * 29 + 9 }}
                  onScroll={({ currentTarget: list }) => {
                    if (baseLimit < baseOptions.length && list.scrollTop + 2 * list.clientHeight >= list.scrollHeight) {
                      setBaseLimit(baseLimit + BASE_PAGE_SIZE);
                    }
                  }}
                >
                  {choices.isPending && <p role="status" className="loading-cue">{translate("Loading branches…")}</p>}
                  {!choices.isPending && !choices.error && (
                    <CommandEmpty>{translate("No matching branches")}</CommandEmpty>
                  )}
                  {baseOptions.slice(0, baseLimit).map((ref) => {
                    const remoteRef = state.remotes.some((name) => ref.startsWith(name + "/"));
                    const Icon = remoteRef ? Globe : GitBranch;
                    return (
                      <CommandItem
                        key={ref}
                        value={ref}
                        aria-label={ref}
                        data-current={ref === base || undefined}
                        disabled={!!busy}
                        onSelect={() => void selectBase(ref)}
                      >
                        <Icon className="size-3.5 text-muted-foreground" />
                        <Hint label={ref}>
                          <span className="min-w-0 flex-1 truncate font-mono">{ref}</span>
                        </Hint>
                        {ref === primaryBase && <span className="text-2xs text-muted-foreground">{translate("Primary branch")}</span>}
                        {ref === base && <Check className="size-3.5 text-primary" />}
                      </CommandItem>
                    );
                  })}
                </CommandList>
              </Command>
              {pinnedBase && (
                <div className="scm-compare-footer">
                  <span>{translate(worktreeBase ? "Pinned for this workspace" : "Pinned for this repo")}</span>
                  <Button size="xs" variant="ghost" disabled={!!busy} onClick={() => void selectBase("")}>
                    {translate(prefs.sourceControlCompareAgainstUpstream && upstreamBase ? "Use upstream" : "Use Primary")}
                  </Button>
                </div>
              )}
              {choices.error && (
                <div className="rs-banner error">
                  <span role="alert" className="rs-error-summary">
                    {message(choices.error)}
                  </span>
                  <div className="rs-line">
                    <RefreshButton variant="ghost" size="xs" className="rs-btn" pending={choices.isFetching} onRefresh={() => choices.refetch()}>
                      {translate("Retry")}
                    </RefreshButton>
                  </div>
                </div>
              )}
              {error && (
                <p className="text-xs text-destructive" role="alert">
                  {error.summary}
                </p>
              )}
            </DialogContent>
          </Dialog>
        )}
        {scope.kind === "all" && (history.error || branchFiles.error) && (
          <div className="rs-banner error">
            <span role="alert" className="rs-error-summary">
              {message(history.error || branchFiles.error)}
            </span>
            <div className="rs-line">
              <button
                type="button"
                className="rs-btn"
                onClick={() => {
                  if (history.error) void history.refetch();
                  if (branchFiles.error) void branchFiles.refetch();
                }}
              >
                {translate("Retry")}
              </button>
            </div>
          </div>
        )}
        {filterQuery &&
          (scope.kind !== "commit" || commitFiles.data) &&
          !(scope.kind === "commit"
            ? filtered.commit.length
            : filtered.staged.length || filtered.changes.length || filtered.conflicts.length ||
              (scope.kind === "all" && filtered.branch.length)) && (
            <p className="px-3 py-2 text-xs text-muted-foreground" role="status">{translate("No matching files")}</p>
          )}
        {scope.kind === "commit" ? (
          <section aria-label={scope.commit.subject}>
            <SectionHeader
              label={translate("Files")}
              count={filtered.commit.length}
              actions={
                <ViewAllChanges
                  onClick={() =>
                    void openSidebarTab(ws, "diff", commitEntity, "Commit " + scope.commit.id.slice(0, 7))
                  }
                />
              }
              collapsed={collapsed.includes("commit")}
              onToggle={() => toggleSection("commit")}
            />
            {!collapsed.includes("commit") &&
              (commitFiles.error ? (
                <div className="rs-banner error">
                  <span role="alert" className="rs-error-summary">
                    {message(commitFiles.error)}
                  </span>
                  <div className="rs-line">
                    <RefreshButton variant="ghost" size="xs" className="rs-btn" pending={commitFiles.isFetching} onRefresh={() => commitFiles.refetch()}>
                      {translate("Retry")}
                    </RefreshButton>
                  </div>
                </div>
              ) : !commitFiles.data ? (
                <div className="h-6" aria-label={translate("Commit files")} aria-busy="true" />
              ) : !commitFiles.data.length ? (
                <p>{translate("No file changes in this commit")}</p>
              ) : (
                <FileListing
                  key={ws + ":" + commitEntity}
                  scope={ws + ":" + commitEntity}
                  filter={filterQuery}
                  scrollElement={scrollElement}
                  files={filtered.commit}
                  tree={tree}
                  renderFile={(f) => fileRow(f, commitEntity)}
                />
              ))}
          </section>
        ) : (
          <>
            {groups.map((group) => {
              const staged = group === "Staged Changes";
              const hiddenFiles = group === "Changes" ? state.hiddenFiles ?? 0 : 0;
              const discardAllLabel = hiddenFiles
                ? translate("Discard shown files")
                : onlyUntracked ? translate("Delete all untracked") : translate("Discard all");
              const files = staged ? filtered.staged : group === "Conflicts" ? filtered.conflicts : filtered.changes;
              if (!files.length) return null;
              return (
                <section key={group} aria-label={translate(group)}>
                  <SectionHeader
                    label={translate(staged && !showScopes ? "Staged" : group)}
                    count={files.length + (filterQuery ? 0 : hiddenFiles)}
                    collapsed={collapsed.includes(group)}
                    onToggle={() => toggleSection(group)}
                    actions={
                      group === "Changes" ? (
                        <>
                          {!filterQuery && canDiscard && (
                            <Hint label={discardAllLabel}>
                              <Button
                                variant="ghost"
                                size="icon-xs"
                                className="size-5"
                                aria-label={discardAllLabel}
                                disabled={!!busy}
                                onClick={() => void prepareDiscard(changes)}
                              >
                                {onlyUntracked ? (
                                  <Trash2 className="size-3.5" />
                                ) : (
                                  <Undo2 className="size-3.5" />
                                )}
                              </Button>
                            </Hint>
                          )}
                          <Hint label={translate("Stage all")}>
                            <Button
                              variant="ghost"
                              size="icon-xs"
                              className="size-5"
                              aria-label={translate("Stage all")}
                              data-index-action=""
                              disabled={!!busy || !!filterQuery}
                              onClick={() => void (hiddenFiles ? act("Stage Files") : run("Stage all", () => changePaths(changes, false)))}
                            >
                              <Plus className="size-3.5" />
                            </Button>
                          </Hint>
                          <ViewAllChanges
                            onClick={() => void openSidebarTab(ws, "diff", "diff:unstaged", "Unstaged changes")}
                          />
                        </>
                      ) : staged ? (
                        <>
                          <Hint label={translate("Unstage all")}>
                            <Button
                              variant="ghost"
                              size="icon-xs"
                              className="size-5"
                              aria-label={translate("Unstage all")}
                              data-index-action=""
                              disabled={!!busy || !!conflicts.length || !!filterQuery}
                              onClick={() => void act("Unstage all")}
                            >
                              <Minus className="size-3.5" />
                            </Button>
                          </Hint>
                          <ViewAllChanges
                            onClick={() => void openSidebarTab(ws, "diff", "diff:staged", "Staged changes")}
                          />
                        </>
                      ) : undefined
                    }
                  />
                  {!collapsed.includes(group) && hiddenFiles > 0 && (
                    <p role="status" className="px-3 py-2 text-xs text-muted-foreground">
                      {t("{{count}} new files are not shown. Add generated folders to .gitignore.", "{{count}} new files are not shown. Add generated folders to .gitignore.", {
                        count: hiddenFiles,
                        defaultValue_one: "{{count}} new file is not shown. Add generated folders to .gitignore.",
                      })}
                    </p>
                  )}
                  {!collapsed.includes(group) && (
                    <FileListing
                      key={ws + ":" + group}
                      scope={ws + ":" + group}
                      filter={filterQuery}
                      scrollElement={scrollElement}
                      files={files}
                      tree={tree}
                      busy={!!busy}
                      folderAction={
                        filterQuery || group === "Conflicts"
                          ? undefined
                          : {
                              staged,
                              run: (items) => void run("Update folder", () => changePaths(items, staged)),
                            }
                      }
                      onDiscardFolder={
                        group === "Changes" && !filterQuery
                          ? (items) => void prepareDiscard(items)
                          : undefined
                      }
                      renderFile={(f) => fileRow(f, staged ? "diff:staged" : "diff:unstaged", staged)}
                    />
                  )}
                </section>
              );
            })}
            {scope.kind === "all" && branchEntity && filtered.branch.length > 0 && (
              <section aria-label={translate("Committed on Branch")}>
                <SectionHeader
                  label={translate("Committed on Branch")}
                  count={filtered.branch.length}
                  countTitle={t("{{count}} files changed vs {{base}}", "{{count}} files changed vs {{base}}", {
                    count: filtered.branch.length,
                    defaultValue_one: "{{count}} file changed vs {{base}}",
                    base: base.replace(/^origin\//, ""),
                  })}
                  actions={
                    <ViewAllChanges
                      onClick={() => void openSidebarTab(ws, "diff", branchEntity, "Branch changes")}
                    />
                  }
                  collapsed={collapsed.includes("branch")}
                  onToggle={() => toggleSection("branch")}
                />
                {!collapsed.includes("branch") && (
                  <FileListing
                    key={ws + ":" + branchEntity}
                    scope={ws + ":" + branchEntity}
                    filter={filterQuery}
                    scrollElement={scrollElement}
                    files={filtered.branch}
                    tree={tree}
                    renderFile={(f) => fileRow(f, branchEntity)}
                  />
                )}
              </section>
            )}
            {scope.kind === "uncommitted" && !state.staged.length && !state.unstaged.length && (
              <p className="px-3 py-2 text-xs text-muted-foreground">{translate("No uncommitted changes")}</p>
            )}
          </>
        )}
      </div>
      {scope.kind !== "commit" && !operation.data && !conflicts.length && (
        <div className="scm-composer">
          {hiddenStaged > 0 && (
            <p role="status" className="mb-1.5 text-xs text-status-warning-foreground">{stagedSummary}</p>
          )}
          {showComposer && (
            <div className="rs-msg">
              <CommitTemplateSlashMenu
                items={canWriteMessage ? slashMatches : []}
                selectedIndex={activeSlashIndex}
                projectName={project?.displayName ?? ""}
                onSelect={selectCommitTemplate}
              />
              <CommitMessageTextarea
                textareaRef={commitInputRef}
                placeholder={translate(canWriteMessage ? "Commit message" : "Stage at least one file to commit")}
                disabled={!canWriteMessage}
                ariaLabel={translate("Commit message")}
                value={msg}
                onChange={(next) => {
                  draftRevision.current++;
                  setMsg(next);
                  setSlashIndex(0);
                  setSlashDismissed(false);
                }}
                onKeyDown={(event) => {
                  if (!slashMatches.length) return;
                  if (event.key === "ArrowDown") {
                    event.preventDefault();
                    setSlashIndex((activeSlashIndex + 1) % slashMatches.length);
                  } else if (event.key === "ArrowUp") {
                    event.preventDefault();
                    setSlashIndex((activeSlashIndex - 1 + slashMatches.length) % slashMatches.length);
                  } else if (event.key === "Enter" && !event.shiftKey && !event.metaKey && !event.ctrlKey) {
                    event.preventDefault();
                    selectCommitTemplate(slashMatches[activeSlashIndex]);
                  } else if (event.key === "Escape") {
                    event.preventDefault();
                    setSlashDismissed(true);
                  }
                }}
              />
              <div className="scm-msg-actions">
                <Hint label={translate("Generate commit message")}>
                  <button
                    type="button"
                    className="scm-msg-action"
                    aria-label={translate("Generate commit message")}
                    disabled={!!busy || !state.staged.length}
                    onClick={() => void act("Generate with AI")}
                  >
                    <Sparkles />
                  </button>
                </Hint>
                {msg.trim() && !msg.startsWith("/") && (
                  <Hint
                    label={
                      draftAlreadySaved
                        ? translate("Saved commit template")
                        : translate("Save as commit template")
                    }
                  >
                    <button
                      type="button"
                      className="scm-msg-action"
                      data-saved={draftAlreadySaved || undefined}
                      data-unsaved={!draftAlreadySaved || undefined}
                      aria-label={
                        draftAlreadySaved
                          ? translate("Saved commit template")
                          : translate("Save as commit template")
                      }
                      disabled={!!busy}
                      onClick={() => {
                        setTemplateView(
                          draftAlreadySaved
                            ? { mode: "list" }
                            : { mode: "form", prefillText: templateFromMessage(msg, templateCtx), closeOnSave: true },
                        );
                        setTemplatesOpen(true);
                      }}
                    >
                      {draftAlreadySaved ? <BookmarkCheck /> : <BookmarkPlus />}
                    </button>
                  </Hint>
                )}
              </div>
            </div>
          )}
          <div className="scm-primary flex min-w-0 items-stretch">
            {showComposer && (
              <CommitTemplatesPopover
                open={templatesOpen}
                onOpenChange={setTemplatesOpen}
                view={templateView}
                onViewChange={setTemplateView}
                templates={commitTemplates}
                projectId={projectId}
                projectName={project?.displayName ?? ""}
                spaceScope={`space:${spaceId}`}
                spaceLabel={space ? spaceName(space) : ""}
                currentMessage={msg}
                ctx={templateCtx}
                disabled={!!busy || !canWriteMessage}
                menuWidth={branchMenuWidth}
                onApply={selectCommitTemplate}
              />
            )}
            <div className="scm-primary-split flex min-w-0 flex-1 items-stretch" data-accent={(primary !== "Stage Files" && !disabledPrimary) || undefined}>
              <Hint label={disabledPrimaryReason}>
                <span className="flex min-w-0 flex-1">
                  <Button
                    variant="default"
                    size="xs"
                    className="min-w-0 flex-1 rounded-r-none px-3 text-2xs"
                    disabled={disabledPrimary}
                    onClick={() => void act(primary, primary === "Fetch" ? state.upstreamRemote : "")}
                  >
                    {busy === primary ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      PrimaryIcon && <PrimaryIcon className="size-3.5" />
                    )}
                    <span className="truncate">{busy === primary ? primaryLabel + "…" : primaryLabel}</span>
                  </Button>
                </span>
              </Hint>
              <DropdownMenu open={actionsOpen} onOpenChange={setActionsOpen}>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="default"
                    size="xs"
                    className="shrink-0 rounded-l-none px-1.5"
                    aria-label={translate("More Git actions")}
                    disabled={!!busy}
                  >
                    <ChevronDown />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" density="compact" className="scm-menu">
                <DropdownMenuItem
                  disabled={!msg.trim() || !state.staged.length || !!conflicts.length}
                  onSelect={() => void act("Commit")}
                >
                  {translate("Commit")}
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={
                    !msg.trim() || !state.staged.length || !!conflicts.length || !canPush
                  }
                  onSelect={() => void act("Commit & Push")}
                >
                  {translate("Commit & Push")}
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={
                    !canSync || !msg.trim() || !state.staged.length || !!conflicts.length
                  }
                  onSelect={() => void act("Commit & Sync")}
                >
                  {translate("Commit & Sync")}
                </DropdownMenuItem>
                <DropdownMenuItem disabled={!state.head} onSelect={() => void act("Amend")}>{translate("Amend Last Commit")}</DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  disabled={!canPush || !canPull || !state.head}
                  onSelect={() => void act("Push")}
                >
                  {translate("Push")}
                </DropdownMenuItem>
                <DropdownMenuItem disabled={!canPull} onSelect={() => void act("Pull")}>{translate("Pull")}</DropdownMenuItem>
                <DropdownMenuItem
                  disabled={!canPull}
                  onSelect={() => void act("Fast-forward")}
                >
                  {translate("Fast-forward only")}
                </DropdownMenuItem>
                <DropdownMenuItem disabled={!state.remotes.length} onSelect={() => void act("Fetch")}>{translate("Fetch")}</DropdownMenuItem>
                <DropdownMenuItem
                  disabled={
                    !comparisonRemote ||
                    !state.branch ||
                    !!operation.data ||
                    !!(state.unstaged.length || state.staged.length)
                  }
                  onSelect={() => void act("Rebase")}
                >{translate("Rebase onto ")}{base}…
                </DropdownMenuItem>
                <DropdownMenuItem disabled={!canSync} onSelect={() => void act("Sync")}>{translate("Sync")}</DropdownMenuItem>
                {trackingRemotes.map((name) => (
                  <DropdownMenuItem key={name}
                    disabled={!state.fetchURLs?.[name]}
                    onSelect={() => void act("Track Branch", name)}
                  >
                    {trackLabel(name)}
                  </DropdownMenuItem>
                ))}
                {!trackingRemotes.length && (!state.upstreamBranch || state.upstreamGone) &&
                  (remote ? [remote] : state.remotes).map((name) => (
                    <DropdownMenuItem key={name}
                      disabled={!state.remoteURLs[name]?.length || !state.branch || !state.head}
                      onSelect={() => void act("Publish Branch", name)}
                    >
                      {state.upstreamGone || !remote ? publishLabel(name) : translate("Publish Branch")}
                    </DropdownMenuItem>
                  ))}
                {state.rewriteLease && (
                  <DropdownMenuItem onSelect={() => void act("Force push with lease")}>{translate("Force Push with Lease")}</DropdownMenuItem>
                )}
                {createReview && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={createReview}>{createLabel ? translate(createLabel) : undefined}</DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
