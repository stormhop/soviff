import { currentLanguage } from "../../shared/i18n/language";
import { msg as translate } from "../../shared/i18n/use-translate";
import { RefreshIcon, useRefresh } from "@/components/ui/refresh-icon";
import { useFileIntent } from "./useFileIntent";
import { Button } from "../../shared/ui/button";
import { HoverCard, HoverCardTrigger, HoverCardContent } from "../../shared/ui/hover-card";
import { FileListing } from "./FileListing";
import { ChangedFileMenu } from "./ChangedFileMenu";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { osPlatform } from "../../app/platform";
import { useTabsStore } from "../../entities/workspace-layout/model/tabs-store";
import { Popover, PopoverTrigger, PopoverContent } from "../../shared/ui/popover";
import { usePanelMemory } from "./usePanelMemory";
import { SubmoduleRow } from "./SubmoduleRow";
import { ChangeFileIcon } from "./ChangeFileIcon";
import { ReviewNotesShelf, type WorkspaceNote } from "./ReviewNotesShelf";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { updateProject, updateWorkspace } from "../../shared/api/workspaces";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "../../shared/ui/dialog";
import { Command, CommandInput, CommandList, CommandItem, CommandEmpty } from "../../shared/ui/command";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  ChevronDown,
  ArrowUp,
  ArrowDownUp,
  CloudUpload,
  Loader2,
  ExternalLink,
  File,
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
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "../../shared/ui/dropdown-menu";
import { Hint } from "../../shared/ui/Hint";
import { openSidebarTab } from "./tabs";
import { fileDiffEntity, fileDiffHeaderSuffix } from "../diff/file-diff-entity";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^Error:\s*/, "");

type ScmError = {
  summary: string;
  detail?: string;
  code?: string;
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
  const summary =
    overrideSummary ??
    (rawSummary
      ? rawSummary.startsWith(syncPrefix)
        ? `${translate("Pulled changes, but push failed")}: ${translate(rawSummary.slice(syncPrefix.length))}`
        : translate(rawSummary)
      : translate("Git operation failed"));
  const detail = overrideSummary
    ? raw || undefined
    : lines.length > 1
      ? lines.slice(1).join("\n").trim() || undefined
      : undefined;
  const needsIdentity = code === "git_identity_required";
  const pushRejected = code === "git_push_rejected";
  const hookFix =
    allowHookFix &&
    (code === "git_hook_failed" ||
      (!code &&
        !/enter a commit message|changed\. refresh|already in progress|wait for the agent|resolve conflicts|stage at least one|cannot amend|closing/i.test(
          raw,
        )));
  return { summary, detail, code, hookFix, pushRejected, needsIdentity };
}

export function primaryAction(
  s: Pick<GitState, "staged" | "unstaged" | "upstreamBranch" | "ahead" | "behind">,
) {
  if (s.staged?.length) return "Commit";
  if (s.unstaged?.length) return "Stage Files";
  if (!s.upstreamBranch) return "Publish Branch";
  if (s.behind) return s.ahead ? "Sync" : "Pull";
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
  const [showNotes, setShowNotes] = useState(false);
  const [basePicker, setBasePicker] = useState(false);
  const [baseQuery, setBaseQuery] = useState("");
  const [scrollElement, setScrollElement] = useState<HTMLDivElement | null>(null);
  const activeTab = useTabsStore((store) => {
    const group = store.groupsByWorktree[ws]?.find((group) => group.id === store.activeGroupIdByWorktree[ws]);
    return store.tabsByWorktree[ws]?.find((tab) => tab.id === group?.activeTabId);
  });
  const [filterOpen, setFilterOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const filterButton = useRef<HTMLButtonElement>(null);
  const filterQuery = filter.trim().toLowerCase();
  const matches = (file: GitFile) => file.path.toLowerCase().includes(filterQuery);
  function closeFileFilter(clear = false) {
    setFilterOpen(false);
    if (clear) setFilter("");
    requestAnimationFrame(() => filterButton.current?.focus());
  }
  const [tree, setTree] = useState(() => {
    try {
      return localStorage.getItem("hunklo.scm.tree") === "true";
    } catch {
      return false;
    }
  });
  const git = useGitStateQuery(repo),
    s = git.data,
    client = useQueryClient();
  const errorRef = useRef<HTMLDivElement>(null);
  const [msg, setMsg] = usePanelMemory<string>("draft", ws, "");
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
      snapshot?: ReturnType<typeof expected>;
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
  const upstreamBase = s?.upstreamRemote && s.upstreamBranch ? s.upstreamRemote + "/" + s.upstreamBranch : "";
  const base = pinnedBase || (prefs.sourceControlCompareAgainstUpstream && upstreamBase) || primaryBase;
  const baseSearch = baseQuery.trim().toLowerCase();
  const stats = useQuery({
    queryKey: ["scm", ws, "stats", base, s?.head, s?.indexTree, s?.unstaged],
    enabled: !!s,
    queryFn: () => post<Record<string, { added: number; deleted: number }>>("numstat-breakdown", { base }),
  });
  const reviewNotes = useQuery({
    queryKey: ["workspace-review-notes", ws],
    enabled: !!s,
    queryFn: ({ signal }) =>
      api<WorkspaceNote[]>("diff/comments", { workspaceId: ws, action: "open-workspace" }, signal),
  });
  const [scope, setScope] = useChangeScope(ws);
  const [collapsed, setCollapsed] = usePanelMemory<string[]>("sections", ws, []);
  const toggleSection = (key: string) =>
    setCollapsed(
      collapsed.includes(key) ? collapsed.filter((section) => section !== key) : [...collapsed, key],
    );
  const history = useQuery({
    queryKey: ["scm", ws, "history", s?.head, base],
    enabled: !!s,
    queryFn: () => post<GitHistory>("history", { base }),
  });
  const branchEntity = base && history.data?.branch ? "diff:branch:" + base : "";
  const branchFiles = useQuery({
    queryKey: ["scm", ws, "scope-files", branchEntity, s?.head],
    enabled: !!branchEntity,
    queryFn: ({ signal }) =>
      api<FileEntry[]>("diff/files", { workspaceId: ws, entityId: branchEntity }, signal),
  });
  const commitEntity = scope.kind === "commit" ? "diff:commit:" + scope.commit.id : "";
  const commitFiles = useQuery({
    queryKey: ["scm", ws, "scope-files", commitEntity],
    enabled: !!commitEntity,
    queryFn: ({ signal }) =>
      api<FileEntry[]>("diff/files", { workspaceId: ws, entityId: commitEntity }, signal),
  });
  const branchRefresh = useRefresh(refresh);
  if (!s)
    return git.error ? (
      <div className="rs-banner error">
        <span role="alert" className="rs-error-summary">
          {message(git.error)}
        </span>
        <div className="rs-line">
          <button type="button" className="rs-btn" onClick={() => void git.refetch()}>
            {translate("Retry")}
          </button>
        </div>
      </div>
    ) : (
      <div aria-busy="true" aria-label={translate("Source Control")} />
    );
  const state = s;
  const expected = (g: GitState = state) => ({
    expectedHead: g.head,
    expectedBranch: g.branch,
    expectedIndex: g.indexTree,
  });
  function openBasePicker() {
    setBaseQuery("");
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
  const remote = state.preferredRemote || state.upstreamRemote || state.remotes[0];
  const comparisonRemote = state.remotes
    .filter((remote) => base.startsWith(remote + "/"))
    .sort((a, b) => b.length - a.length)[0];
  const primary = primaryAction(state);
  const PrimaryIcon = {
    "Stage Files": Plus,
    Commit: Check,
    Sync: ArrowDownUp,
    Push: ArrowUp,
    "Publish Branch": CloudUpload,
    Pull: null,
  }[primary];
  const rebasing = operation.data === "rebase";
  const isConflict = (file: GitFile) =>
    file.status === "U" || Object.hasOwn(state.conflictFiles ?? {}, file.path);
  const conflicts = [
    ...new Map(
      [...state.staged, ...state.unstaged].filter(isConflict).map((file) => [file.path, file]),
    ).values(),
  ];
  const stagedChanges = state.staged.filter((file) => !isConflict(file));
  const changes = state.unstaged.filter((file) => !isConflict(file));

  async function refresh() {
    invalidateRepoQueries(repo);
    await client.invalidateQueries({ queryKey: ["scm", ws] });
  }
  function refreshAfterPush() {
    void client.invalidateQueries({ queryKey: queryKeys.gitState(repo) });
    void client.invalidateQueries({ queryKey: ["scm", ws] });
  }
  function optimisticPush(g: GitState, pushedRemote = remote, pushedDestination = g.upstreamBranch || g.branch) {
    client.setQueryData<GitState>(queryKeys.gitState(repo), (prev) => {
      if (!prev || prev.head !== state.head) return prev;
      return {
        ...prev,
        head: g.head,
        staged: g.head !== prev.head ? [] : prev.staged,
        ahead: 0,
        behind: prev.behind ?? 0,
        rewriteLease: undefined,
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
  const push = (g: GitState) =>
    post("push", {
      ...expected(g),
      remote,
      destination: g.upstreamBranch || g.branch,
      expectedRemoteURLs: g.remoteURLs[remote],
    });
  async function commit(
    kind: "Commit" | "Amend" | "Commit & Push" | "Commit & Sync",
    identity?: { authorName: string; authorEmail: string },
  ) {
    if (!msg.trim() && kind !== "Amend") {
      fail(translate("Enter a commit message"));
      return;
    }
    if (conflicts.length || (!state.staged.length && kind !== "Amend")) {
      fail(conflicts.length ? translate("Resolve conflicts before committing") : translate("Stage at least one file to commit"));
      return;
    }
    const pushingAfter =
      kind === "Commit & Push" ||
      (kind === "Commit" && prefs.pushAfter && state.remotes.length > 0 && Boolean(state.branch));
    await run(
      kind,
      async () => {
        let committedHead = "";
        try {
          const committed = await post<{ message?: string; head?: string }>(
            kind === "Amend" ? "amend" : "commit",
            {
              ...expected(),
              message: msg,
              ...(identity ? { authorName: identity.authorName, authorEmail: identity.authorEmail } : {}),
            },
          );
          committedHead = committed?.head ?? "";
          setMsg("");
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
            const fresh = await post<GitState>("state");
            await post("sync", {
              ...expected(fresh),
              remote: fresh.upstreamRemote,
              destination: fresh.upstreamBranch,
              expectedRemoteURLs: fresh.remoteURLs[fresh.upstreamRemote],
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
    await run("Review discard", async () => {
      const discards = files.map((file) => file.path);
      const untracked = files.length > 0 && files.every((file) => file.status === "?");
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
    switch (a) {
      case "Commit":
      case "Commit & Push":
      case "Commit & Sync":
        return commit(a);
      case "Amend":
        return ask({ action: "Amend" });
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
        return run(a, () => post("fetch"));
      case "Rebase":
        return ask({ action: a, path: base, hash: state.head });
      case "Pull":
      case "Fast-forward":
      case "Sync":
        return run(a, () =>
          post(a.toLowerCase(), {
            ...expected(),
            remote: state.upstreamRemote,
            destination: state.upstreamBranch,
            expectedRemoteURLs: state.remoteURLs[state.upstreamRemote],
          }),
        );
      case "Force push with lease":
        return ask({ action: a });
      case "Push":
      case "Publish Branch":
        return run(a, async () => {
          await push(state);
          optimisticPush(state);
        }, "push");
      case "Abort":
        return ask({ action: "Abort", operation: operation.data });
      case "Continue":
        return run(a, () => post("operation/continue", { action: operation.data }));
      case "Generate with AI":
        return run(a, async () => setMsg(await post<string>("agent-action", { action: "generate" })));
      case "Resolve":
      case "Fix with AI": {
        const hookErrorText = [error?.summary, error?.detail].filter(Boolean).join("\n");
        return run(a, () =>
          post("agent-action", {
            action: "fix",
            prompt:
              a === "Resolve"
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
          await post("discard-selection", {
            ...confirm.snapshot,
            paths: confirm.discards,
            hash,
            action: "discard",
          });
        } else {
          await post("discard-file", { ...confirm.snapshot, path, hash });
        }
      });
    if (action === "Keep deletion")
      await run(action, () =>
        post("conflict-deletion", { ...confirm.snapshot, action: "resolve", path, hash }),
      );
    if (action === "Amend") await commit("Amend");
    if (action === "Rebase" && path && hash)
      await run(action, () =>
        post("rebase", {
          ...expected(),
          expectedHead: hash,
          base: path,
          remote: comparisonRemote,
        }),
      );
    if (action === "Abort") ask({ ...confirm, action: "Confirm abort" });
    if (action === "Confirm abort")
      await run("Abort", () => post("operation/abort", { action: confirm.operation }));
    if (action === "Force push with lease")
      await run(action, async () => {
        await post("force-with-lease", {
          ...expected(),
          hash: state.rewriteLease,
          remote: state.upstreamRemote,
          destination: state.upstreamBranch,
          expectedRemoteURLs: state.remoteURLs[state.upstreamRemote],
        });
        optimisticPush(state, state.upstreamRemote, state.upstreamBranch);
      }, "push");
  }
  async function checkout(name: string, create: boolean) {
    await run(create ? "Create branch" : "Checkout", () =>
      post("checkout", { branchName: name, action: create ? "create" : "switch" }),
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
  const disabledPrimary =
    !!busy ||
    (primary === "Commit" && (!msg.trim() || !!conflicts.length)) ||
    (["Push", "Publish Branch"].includes(primary) && (!state.remotes.length || !state.branch || !state.head)) ||
    (primary === "Push" && !state.ahead && !state.rewriteLease) ||
    (["Pull", "Sync"].includes(primary) && (!state.branch || !state.upstreamBranch));
  const disabledPrimaryReason = busy
    ? undefined
    : primary === "Commit" && conflicts.length
      ? translate("Resolve conflicts before committing")
      : primary === "Commit" && !msg.trim()
        ? translate("Enter a commit message")
        : primary === "Publish Branch" && !state.remotes.length
          ? translate("Add a Git remote before publishing")
          : primary === "Publish Branch" && !state.branch
            ? translate("Check out a branch before publishing")
            : primary === "Publish Branch" && !state.head
              ? translate("Create a commit before publishing")
              : primary === "Push" && !state.remotes.length
                ? translate("Add a Git remote before pushing")
                : primary === "Push" && !state.branch
                  ? translate("Check out a branch before pushing")
                  : primary === "Push" && !state.head
                    ? translate("Create a commit before pushing")
              : primary === "Push" && !state.ahead && !state.rewriteLease
                ? translate("No local commits to push")
                : ["Pull", "Sync"].includes(primary) && !state.branch
                  ? translate("Check out a branch before pulling")
                  : ["Pull", "Sync"].includes(primary) && !state.upstreamBranch
                    ? translate("No upstream branch configured")
                    : undefined;
  const uncommittedFiles = new Set([...state.staged, ...state.unstaged].map((f) => f.path)).size;
  const allFiles = new Set(
    [...state.staged, ...state.unstaged, ...(branchEntity ? (branchFiles.data ?? []) : [])].map(
      (f) => f.path,
    ),
  ).size;
  const scopeFiles =
    scope.kind === "all"
      ? allFiles
      : scope.kind === "uncommitted"
        ? uncommittedFiles
        : commitFiles.data?.length;
  const showComposer =
    scope.kind !== "all" || !history.data || !!allFiles || (branchEntity && !branchFiles.data);
  const groups = (
    prefs.sourceControlGroupOrder === "staged-first"
      ? ["Conflicts", "Staged Changes", "Changes"]
      : ["Conflicts", "Changes", "Staged Changes"]
  ) as ("Conflicts" | "Changes" | "Staged Changes")[];

  const noteCounts = new Map<string, number>();
  for (const note of reviewNotes.data ?? []) noteCounts.set(note.path, (noteCounts.get(note.path) ?? 0) + 1);
  const fileRow = (f: GitFile, entity: string, staged?: boolean) => {
    if (f.submodule && staged !== undefined && !isConflict(f))
      return (
        <SubmoduleRow
          ws={ws}
          repo={repo}
          file={f}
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
    const current =
      activeTab?.entityId === fileId ||
      (activeTab?.contentType === "editor" &&
        activeTab.entityId === f.path &&
        (staged === false || (staged === true && !state.unstaged.some((other) => other.path === f.path))));
    const open = (preview: boolean, event?: MouseEvent) => {
      const split =
        !!event && (event.altKey || event.shiftKey || (osPlatform === "mac" ? event.metaKey : event.ctrlKey));
      void openSidebarTab(ws, "diff", fileId, name + " (" + fileDiffHeaderSuffix(entity) + ")", !split && preview, split, undefined, split).catch((e) =>
        fail(message(e)),
      );
    };
    const noteCount = noteCounts.get(f.path);
    const prepare = () => {
      if (!f.binary && (f.added ?? 0) + (f.deleted ?? 0) < 3000) intent.prepare(f.path, entity, f.previousPath);
    };
    const conflict = staged === false ? state.conflictFiles?.[f.path] : undefined;
    const resolvesDeletion = conflict?.missing || conflict?.kind === "UD" || conflict?.kind === "DU";
    const deleted = f.status === "D" || !!conflict?.missing;
    const untracked = f.status === "?";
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
            event.dataTransfer.setData("application/x-hunklo-path", f.path);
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
          <ChangeFileIcon path={f.path} status={f.status} />
          <button className="rs-path" aria-label={f.path}>
            {name}
            {!tree && dir && <span className="rs-dir">{dir}</span>}
          </button>
          {conflict && (
            <span className="rs-dir">
              {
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
                )[conflict.kind]
              }
            </span>
          )}
          {noteCount && (
            <span className="scm-note-count" aria-label={noteCount + translate(" review notes")}>
              <MessageSquare />
              {noteCount}
            </span>
          )}
          <span className="rs-num">
            {!!f.added && <span className="add">+{f.added}</span>}{" "}
            {!!f.deleted && <span className="del">−{f.deleted}</span>}
          </span>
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

  return (
    <div
      className="scm-panel"
      onKeyDown={(e) => {
        if (
          scope.kind !== "commit" &&
          !operation.data &&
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
      {!operation.data && (
        <div
          className="scm-header"
          role="group"
          aria-label={(state.branch || translate("Detached HEAD")) + " → " + base}
        >
          <div className="scm-head-row">
            <Popover
              open={picker}
              onOpenChange={(open) => {
                pick(open);
                branchName("");
              }}
            >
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
              <PopoverContent align="start" className="w-80 p-0">
                <Command shouldFilter={false}>
                  <CommandInput
                    aria-label={translate("Branch name")}
                    placeholder={translate("Search branches")}
                    value={branch}
                    onValueChange={branchName}
                  />
                  <CommandList>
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
                          <GitBranch />
                          {b}
                          {b === state.branch && <Check className="ml-auto" />}
                        </CommandItem>
                      ))}
                    {branches.data && branch.trim() && !branches.data.includes(branch.trim()) && (
                      <CommandItem
                        value={"create:" + branch.trim()}
                        disabled={!!busy}
                        onSelect={() => void checkout(branch.trim(), true)}
                      >
                        <Plus />{translate("Create branch ")}{branch.trim()}
                      </CommandItem>
                    )}
                    {branches.error && (
                      <div className="p-2 text-xs text-destructive" role="alert">
                        {message(branches.error)}{" "}
                        <button type="button" className="underline" onClick={() => void branches.refetch()}>
                          {translate("Retry")}
                        </button>
                      </div>
                    )}
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>
            {review ? (
              <div className="rs-line">
                <span
                  className={"rs-chip " + (review.state === "merged" ? "" : review.isDraft ? "" : "green")}
                >
                  {(review.provider === "GitLab" ? "!" : "#") + review.number}{" "}
                  {review.isDraft ? translate("Draft") : translate(review.state.charAt(0).toUpperCase() + review.state.slice(1))}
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
                  <Hint label={translate("Open pull request")}>
                    <a
                      className="rs-icon"
                      aria-label={translate("Open pull request")}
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
                <Button size="xs" className="h-6 shrink-0 px-2 text-[11px]" onClick={createReview}>
                  {createLabel ? translate(createLabel) : undefined}
                </Button>
              )
            )}
          </div>
          <div className="scm-status-line">
            {!!history.data?.ahead && (
              <Hint label={history.data.ahead + translate(" commits ahead of ") + base}>
                <span tabIndex={0} aria-label={translate("Ahead of ") + base}>
                  ↑{history.data.ahead}
                </span>
              </Hint>
            )}
            {!!history.data?.behind && (
              <Hint label={history.data.behind + translate(" commits behind ") + base}>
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
                        {k} · {share(k)}%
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
      <div className="rs-scroll scm-scroll" ref={setScrollElement}>
        {!showComposer && !filterQuery && (
          <div className="px-4 py-6">
            <div className="text-sm font-medium">{translate("No changes")}</div>
            <div className="mt-1 text-xs text-muted-foreground">{translate("Nothing ahead of ")}{base.replace(/^origin\//, "")}
            </div>
          </div>
        )}
        {scope.kind !== "commit" && !operation.data && !conflicts.length && (
          <div className="px-3 pb-2">
            {showComposer && (
              <div className="rs-msg">
                <textarea
                  className="mt-0.5 min-h-14 w-full resize-none appearance-none rounded-md border border-input bg-background px-2 py-1.5 pr-8 text-xs text-foreground shadow-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring dark:bg-input/30"
                  placeholder={translate("Message")}
                  aria-label={translate("Commit message")}
                  rows={Math.min(12, Math.max(2, msg.split("\n", 12).length))}
                  value={msg}
                  onChange={(e) => setMsg(e.target.value)}
                />
                <Hint label={translate("Generate commit message")}>
                  <button
                    className="absolute right-1.5 top-1.5 inline-flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-accent"
                    aria-label={translate("Generate commit message")}
                    disabled={!!busy || !state.staged.length}
                    onClick={() => void act("Generate with AI")}
                  >
                    <Sparkles />
                  </button>
                </Hint>
              </div>
            )}
            <div className="mt-1 flex min-w-0 items-stretch">
              <Hint label={disabledPrimaryReason}>
                <span className="flex min-w-0 flex-1">
                  <Button
                    variant="outline"
                    size="xs"
                    className="min-w-0 flex-1 rounded-r-none px-3 text-[11px]"
                    disabled={disabledPrimary}
                    onClick={() => void act(primary)}
                  >
                    {busy === primary ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      PrimaryIcon && <PrimaryIcon className="size-3.5" />
                    )}
                    <span className="truncate">{busy && busy === primary ? translate(primary) + "…" : translate(primary)}</span>
                  </Button>
                </span>
              </Hint>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="outline"
                    size="xs"
                    className="shrink-0 rounded-l-none border-l border-border px-1.5"
                    aria-label={translate("More Git actions")}
                    disabled={!!busy}
                  >
                    <ChevronDown />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem
                    disabled={!msg.trim() || !state.staged.length || !!conflicts.length}
                    onSelect={() => void act("Commit")}
                  >
                    {translate("Commit")}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={
                      !msg.trim() || !state.staged.length || !!conflicts.length || !state.remotes.length || !state.branch
                    }
                    onSelect={() => void act("Commit & Push")}
                  >
                    {translate("Commit & Push")}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={
                      !state.upstreamBranch || !msg.trim() || !state.staged.length || !!conflicts.length || !state.branch
                    }
                    onSelect={() => void act("Commit & Sync")}
                  >
                    {translate("Commit & Sync")}
                  </DropdownMenuItem>
                  <DropdownMenuItem disabled={!state.head} onSelect={() => void act("Amend")}>{translate("Amend Last Commit")}</DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    disabled={!state.remotes.length || !state.upstreamBranch || !state.branch || !state.head}
                    onSelect={() => void act("Push")}
                  >
                    {translate("Push")}
                  </DropdownMenuItem>
                  <DropdownMenuItem disabled={!state.upstreamBranch || !state.branch} onSelect={() => void act("Pull")}>{translate("Pull")}</DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={!state.upstreamBranch || !state.branch}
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
                  <DropdownMenuItem disabled={!state.upstreamBranch || !state.branch} onSelect={() => void act("Sync")}>{translate("Sync")}</DropdownMenuItem>
                  {!state.upstreamBranch && (
                    <DropdownMenuItem
                      disabled={!state.remotes.length || !state.branch || !state.head}
                      onSelect={() => void act("Publish Branch")}
                    >
                      {translate("Publish Branch")}
                    </DropdownMenuItem>
                  )}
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
        )}
        {operation.data && (
          <div className="rs-banner warn" role="status">
            <b>{operation.data.charAt(0).toUpperCase() + operation.data.slice(1)}{translate(" in progress")}</b>
            <div className="rs-line">
              {(rebasing && state.remotes.length
                ? ["Resolve", "Continue", "Abort", "Fetch"]
                : ["Resolve", "Continue", "Abort"]
              ).map((a) => (
                <button
                  key={a}
                  className={"rs-btn" + (a === "Abort" ? " danger" : "")}
                  disabled={!!busy || (a === "Continue" && conflicts.length > 0)}
                  onClick={() => void act(a)}
                >
                  {translate(a)}
                </button>
              ))}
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
                      ? translate("Delete ") + fileCount(confirm.discards.length) + "?"
                      : translate("Delete untracked file?")
                    : translate("Discard changes in ") + fileCount(confirm.discards?.length ?? 1) + "?"
                  : confirm.action === "Keep deletion"
                    ? translate("Delete the working file and resolve this conflict?")
                    : confirm.action === "Amend"
                      ? translate("Rewrite the last commit?")
                      : confirm.action === "Force push with lease"
                        ? translate("Replace the remote branch with the rewritten history?")
                        : confirm.action === "Confirm abort"
                          ? translate("Abort and discard the ") + (confirm.operation || translate("operation")) + translate(" progress?")
                          : translate("Abort this ") + (confirm.operation || translate("operation")) + "?"}
            </b>
            {confirm.path && confirm.action !== "Rebase" && <span className="rs-dim">{confirm.path}</span>}
            {confirm.discards && (
              <ul className="max-h-32 overflow-auto">
                {confirm.discards.map((path) => (
                  <li key={path}>{path}</li>
                ))}
              </ul>
            )}
            {confirm.action === "Discard" && <span className="rs-dim">{translate("This cannot be undone.")}</span>}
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
            {error.detail && <pre className="rs-error-detail scrollbar-sleek">{error.detail}</pre>}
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
                    {state.upstreamBranch && (
                      <>
                        <button type="button" className="rs-btn" disabled={!!busy} onClick={() => void act("Pull")}>
                          {translate("Pull")}
                        </button>
                        <button type="button" className="rs-btn" disabled={!!busy} onClick={() => void act("Sync")}>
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
            <DialogContent size="form">
              <DialogTitle>{translate("Change Base Ref")}</DialogTitle>
              <DialogDescription>{translate("Pick the branch compare target for this repository.")}</DialogDescription>
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium">{base}</div>
                  <p className="text-xs text-muted-foreground">
                    {worktreeBase
                      ? translate("Pinned for this workspace")
                      : pinnedBase
                        ? translate("Pinned for this repo")
                        : prefs.sourceControlCompareAgainstUpstream && upstreamBase
                          ? translate("Following upstream branch")
                          : translate("Following primary branch (") + primaryBase + ")"}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!pinnedBase || !!busy}
                  onClick={() => void selectBase("")}
                >
                  {translate("Use Primary")}
                </Button>
              </div>
              {state.remotes.length > 1 && (
                <p className="text-xs text-muted-foreground">{translate("Search by remote name or full branch ref to narrow results.")}</p>
              )}
              <Command label={translate("Comparison branches")} surface="inline" shouldFilter={false} loop>
                <CommandInput
                  autoFocus
                  placeholder={translate("Search branches by name…")}
                  value={baseQuery}
                  onValueChange={setBaseQuery}
                />
                {baseSearch.length >= 2 && (
                  <CommandList className="max-h-48">
                    {!choices.isFetching && <CommandEmpty>{translate("No matching branches")}</CommandEmpty>}
                    {choices.data?.refs
                      .filter((ref) => ref.toLowerCase().includes(baseSearch))
                      .slice(0, 20)
                      .map((ref) => (
                        <CommandItem
                          key={ref}
                          value={ref}
                          disabled={!!busy}
                          onSelect={() => void selectBase(ref)}
                        >
                          {ref}
                          {ref === base && <Check className="ml-auto size-3.5" />}
                        </CommandItem>
                      ))}
                  </CommandList>
                )}
              </Command>
              {choices.isPending && <p role="status">{translate("Loading branches…")}</p>}
              {choices.error && (
                <div className="rs-banner error">
                  <span role="alert" className="rs-error-summary">
                    {message(choices.error)}
                  </span>
                  <div className="rs-line">
                    <button type="button" className="rs-btn" onClick={() => void choices.refetch()}>
                      {translate("Retry")}
                    </button>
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
        <div className="scm-scope-sticky">
          <ChangeScopeBar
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
            actions={
              <>
                <Hint label={translate("Filter files by name")}>
                  <Button
                    ref={filterButton}
                    variant="ghost"
                    size="icon-xs"
                    className="size-5"
                    aria-label={filterQuery ? translate("Filter: ") + filter : translate("Filter files by name")}
                    data-filtered={filterQuery ? true : undefined}
                    aria-expanded={filterOpen}
                    onClick={() => {
                      setFilterOpen(true);
                    }}
                  >
                    <Search className="size-3.5" />
                  </Button>
                </Hint>
                <Hint label={tree ? translate("View as list") : translate("View as tree")}>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    className="size-5"
                    aria-label={tree ? translate("View as list") : translate("View as tree")}
                    onClick={() => {
                      setTree(!tree);
                      try {
                        localStorage.setItem("hunklo.scm.tree", String(!tree));
                      } catch {}
                    }}
                  >
                    {tree ? <List className="size-3.5" /> : <ListTree className="size-3.5" />}
                  </Button>
                </Hint>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      className="size-5"
                      aria-label={translate("More source control actions")}
                    >
                      <MoreHorizontal className="size-3.5" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem
                      onSelect={() => void openSidebarTab(ws, "git-graph", "graph", "Git Graph")}
                    >
                      <GitGraph />{translate("Graph")}</DropdownMenuItem>
                    <DropdownMenuItem onSelect={openBasePicker}>
                      <Settings2 />{translate("Change Base Ref…")}</DropdownMenuItem>
                    <DropdownMenuItem aria-busy={branchRefresh.refreshing} disabled={branchRefresh.refreshing} onSelect={(event) => {
                      event.preventDefault();
                      void branchRefresh.refresh();
                    }}>
                      <RefreshIcon busy={branchRefresh.refreshing} />{translate("Refresh branch compare")}</DropdownMenuItem>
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
              </>
            }
          />
        </div>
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
          !(
            scope.kind === "commit"
              ? (commitFiles.data ?? [])
              : [
                  ...state.staged,
                  ...state.unstaged,
                  ...(scope.kind === "all" ? (branchFiles.data ?? []) : []),
                ]
          ).some(matches) && (
            <p className="px-3 py-2 text-xs text-muted-foreground" role="status">{translate("No matching files")}</p>
          )}
        {scope.kind === "commit" ? (
          <section aria-label={scope.commit.subject}>
            <SectionHeader
              label={translate("Files")}
              count={commitFiles.data?.length ?? 0}
              actions={
                <Button
                  variant="ghost"
                  size="xs"
                  className="h-5 px-1.5 text-xs"
                  onClick={() =>
                    void openSidebarTab(ws, "diff", commitEntity, "Commit " + scope.commit.id.slice(0, 7))
                  }
                >
                  {translate("View all")}
                </Button>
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
                    <button type="button" className="rs-btn" onClick={() => void commitFiles.refetch()}>
                      {translate("Retry")}
                    </button>
                  </div>
                </div>
              ) : !commitFiles.data ? (
                <div className="h-6" aria-label={translate("Commit files")} aria-busy="true" />
              ) : !commitFiles.data.length ? (
                <p>{translate("No file changes in this commit")}</p>
              ) : (
                <FileListing
                  scrollElement={scrollElement}
                  files={commitFiles.data.filter(matches)}
                  tree={tree}
                  renderFile={(f) => fileRow(f, commitEntity)}
                />
              ))}
          </section>
        ) : (
          <>
            {groups.map((group) => {
              const staged = group === "Staged Changes";
              const files = (staged ? stagedChanges : group === "Conflicts" ? conflicts : changes).filter(
                matches,
              );
              if (!files.length) return null;
              return (
                <section key={group} aria-label={translate(group)}>
                  <SectionHeader
                    label={translate(group)}
                    count={files.length}
                    collapsed={collapsed.includes(group)}
                    onToggle={() => toggleSection(group)}
                    actions={
                      group === "Changes" ? (
                        <>
                          {!filterQuery && (
                            <Hint
                              label={
                                changes.length > 0 && changes.every((file) => file.status === "?")
                                  ? translate("Delete all untracked")
                                  : translate("Discard all")
                              }
                            >
                              <Button
                                variant="ghost"
                                size="icon-xs"
                                className="size-5"
                                aria-label={
                                  changes.length > 0 && changes.every((file) => file.status === "?")
                                    ? translate("Delete all untracked")
                                    : translate("Discard all")
                                }
                                disabled={!!busy}
                                onClick={() => void prepareDiscard(changes)}
                              >
                                {changes.length > 0 && changes.every((file) => file.status === "?") ? (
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
                              disabled={!!busy || !!filterQuery}
                              onClick={() => void run("Stage all", () => changePaths(changes, false))}
                            >
                              <Plus className="size-3.5" />
                            </Button>
                          </Hint>
                          <Button
                            variant="ghost"
                            size="xs"
                            className="h-5 px-1.5 text-xs font-normal text-muted-foreground"
                            onClick={() =>
                              void openSidebarTab(ws, "diff", "diff:unstaged", "Unstaged changes")
                            }
                          >
                            {translate("View all")}
                          </Button>
                        </>
                      ) : staged ? (
                        <>
                          <Hint label={translate("Unstage all")}>
                            <Button
                              variant="ghost"
                              size="icon-xs"
                              className="size-5"
                              aria-label={translate("Unstage all")}
                              disabled={!!busy || !!conflicts.length || !!filterQuery}
                              onClick={() => void act("Unstage all")}
                            >
                              <Minus className="size-3.5" />
                            </Button>
                          </Hint>
                          <Button
                            variant="ghost"
                            size="xs"
                            className="h-5 px-1.5"
                            onClick={() => void openSidebarTab(ws, "diff", "diff:staged", "Staged changes")}
                          >
                            {translate("View all")}
                          </Button>
                        </>
                      ) : undefined
                    }
                  />
                  {!collapsed.includes(group) && (
                    <FileListing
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
            {scope.kind === "all" && branchEntity && (branchFiles.data?.length ?? 0) > 0 && (
              <section aria-label={translate("Committed on Branch")}>
                <SectionHeader
                  label={translate("Committed on Branch")}
                  count={branchFiles.data!.length}
                  countTitle={
                    fileCount(branchFiles.data!.length) + " changed vs " + base.replace(/^origin\//, "")
                  }
                  actions={
                    <Button
                      variant="ghost"
                      size="xs"
                      className="h-5 px-1.5 text-xs"
                      onClick={() => void openSidebarTab(ws, "diff", branchEntity, "Branch changes")}
                    >
                      {translate("View all")}
                    </Button>
                  }
                  collapsed={collapsed.includes("branch")}
                  onToggle={() => toggleSection("branch")}
                />
                {!collapsed.includes("branch") && (
                  <FileListing
                    scrollElement={scrollElement}
                    files={branchFiles.data!.filter(matches)}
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
    </div>
  );
}
