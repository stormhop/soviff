import { useEffect, useMemo, useRef, useState } from "react";
import { Check, RefreshCw } from "lucide-react";
import { api } from "../shared/api/client";
import { nativeWindow } from "./platform";
import type { Provider } from "../entities/provider/model/types";
import {
  comparisons,
  emptyNotes,
  type CommentAnchor,
  type Diff,
  type Line,
  type LineEditTarget,
  type Notes,
  type Query,
  type Snapshot,
} from "../entities/diff/model/types";
import { ComparisonDialog, shortRef } from "../features/revision-picker/ui/ComparisonDialog";
import { GitWorkflow } from "../features/git-workflow/ui/GitWorkflowDialog";
import { OpenProjectDialog } from "../features/open-project/ui/OpenProjectDialog";
import { Titlebar } from "../widgets/titlebar/ui/Titlebar";
import { patchPreview } from "../widgets/diff-viewer/ui/DiffView";
import { SplitDiffDock } from "../widgets/diff-viewer/ui/SplitDiffDock";
import { AgentWorkspace, type ReviewScope } from "../pages/agent/ui/AgentWorkspace";
import { ChangesWorkspace } from "../pages/changes/ui/ChangesWorkspace";
import { ProviderManager } from "../pages/providers/ui/ProviderManager";

export function App() {
  const [initializing, setInitializing] = useState(true);
  const [tab, setTab] = useState("agent");
  const [providers, setProviders] = useState<Provider[] | null>(null);
  const [providerError, setProviderError] = useState("");
  const [provider, setProvider] = useState(localStorage.getItem("agent-provider") || "");
  const [providerPage, setProviderPage] = useState<{ id: string; back: string } | null>(null);
  const [newSessionRequest, setNewSessionRequest] = useState(0);
  const [query, setQuery] = useState<Query>({ repo: "", mode: "working", base: "" });
  const [taskSourceRepo, setTaskSourceRepo] = useState("");
  const [sourceBranch, setSourceBranch] = useState("");
  const [agentScope, setAgentScope] = useState<ReviewScope>({ repo: "" });
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [selected, setSelected] = useState("");
  const [diff, setDiff] = useState<Diff | null>(null);
  const [lineEdit, setLineEdit] = useState<LineEditTarget | null>(null);
  const [notes, setNotes] = useState<Notes>(emptyNotes);
  const notesRef = useRef(notes);
  const [filter, setFilter] = useState("");
  const [layout, setLayout] = useState(localStorage.getItem("review-layout") || "split");
  const [splitDiffOpen, setSplitDiffOpen] = useState(() => {
    const stored = localStorage.getItem("split-diff-open");
    return stored !== null ? stored === "true" : matchMedia("(min-width: 1180px)").matches;
  });
  const [dockLayout, setDockLayout] = useState<"unified" | "split">(() =>
    localStorage.getItem("split-diff-layout") === "split" ? "split" : "unified",
  );
  const [compactReview, setCompactReview] = useState(() => matchMedia("(max-width: 1060px)").matches);
  const [panelPreferences, setPanelPreferences] = useState(() => ({
    wide: localStorage.getItem("review-panel"),
    compact: localStorage.getItem("review-panel-compact"),
  }));
  const [revealComment, setRevealComment] = useState(false);
  const [gitWorkflowOpen, setGitWorkflowOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [scopeLoading, setScopeLoading] = useState(false);
  const [diffBusy, setDiffBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("Saved locally");
  const [toast, setToast] = useState("");
  const [revisions, setRevisions] = useState(false);
  const [attachmentRequest, setAttachmentRequest] = useState(0);
  const fileSearch = useRef<HTMLInputElement>(null);
  const diffRef = useRef<Diff | null>(null);
  const checkedHashes = useRef(new Map<string, string>());
  const [open, setOpen] = useState(false);
  const [path, setPath] = useState("");
  const [initFolder, setInitFolder] = useState("");
  const [recent, setRecent] = useState<string[]>([]);
  const [anchor, setAnchor] = useState<CommentAnchor | null>(null);
  const [draft, setDraft] = useState("");
  const [light, setLight] = useState(localStorage.getItem("review-light") === "true");

  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const serial = useRef(0);
  const diffSerial = useRef(0);
  const queryRef = useRef(query);
  const taskSourceRepoRef = useRef("");
  const loadingScope = useRef(false);
  const saveVersion = useRef(0);
  const selectionRef = useRef(selected);
  const tabRef = useRef(tab);
  tabRef.current = tab;

  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));

  async function loadProviders() {
    setProviderError("");
    try {
      const list = await api<Provider[]>("agent/providers");
      setProviders(list);
      setProvider((current) =>
        list.some((p) => p.id === current)
          ? current
          : (list.find((p) => p.ready) || list[0])?.id || "",
      );
      return list;
    } catch (err) {
      setProviderError(err instanceof Error ? err.message : String(err));
      throw err;
    }
  }

  useEffect(() => {
    void loadProviders().catch(() => {});
  }, []);

  function openProviders(id?: string) {
    setOpen(false);
    setProviderPage((current) => ({
      id: id || current?.id || provider,
      back: tab === "providers" ? current?.back || "agent" : tab,
    }));
    setTab("providers");
  }

  function chooseProvider(id: string) {
    setProvider(id);
    localStorage.setItem("agent-provider", id);
  }

  function useProvider(id: string) {
    chooseProvider(id);
    setNewSessionRequest((n) => n + 1);
    setTab("agent");
    setProviderPage(null);
    if (!query.repo) setOpen(true);
  }

  function changeNotes(next: Notes) {
    const version = ++saveVersion.current;
    notesRef.current = next;
    setNotes(next);
    setSaved("Saving…");
    const scope = queryRef.current;
    queue.current = queue.current
      .catch(() => {})
      .then(() => api("save", { ...scope, notes: next }))
      .then(() => {
        if (version === saveVersion.current) setSaved("Saved locally");
      })
      .catch((e) => {
        if (version === saveVersion.current) {
          setSaved("Save failed");
          fail(e);
        }
        throw e;
      });
    queue.current.catch(() => {});
  }

  async function loadDiff(q: Query, file: string, refresh = false) {
    const id = ++diffSerial.current;
    if (!refresh || !file) {
      diffRef.current = null;
      setDiff(null);
      setAnchor(null);
      setDraft("");
      setRevealComment(false);
    }
    setDiffBusy(!refresh || !diffRef.current);
    if (!file) {
      setDiffBusy(false);
      return;
    }
    try {
      const d = await api<Diff>("diff", { ...q, path: file });
      if (id === diffSerial.current) {
        diffRef.current = d;
        checkedHashes.current.set(file, d.hash);
        setDiff(d);
      }
    } catch (e) {
      if (id === diffSerial.current) {
        diffRef.current = null;
        setDiff(null);
        fail(e);
      }
    } finally {
      if (id === diffSerial.current) setDiffBusy(false);
    }
  }

  async function load(
    q: Query,
    restore = true,
    requestedPath?: string,
    sourceRepo?: string,
    preserveSelection = false,
  ) {
    const id = ++serial.current;
    const previous = queryRef.current;
    const changingScope =
      q.repo !== previous.repo ||
      q.mode !== previous.mode ||
      q.base !== previous.base ||
      q.head !== previous.head;
    if (changingScope || (requestedPath && requestedPath !== selectionRef.current)) setLineEdit(null);
    loadingScope.current = true;
    setScopeLoading(changingScope);
    setBusy(true);
    setError("");
    try {
      await queue.current;
      const s = await api<Snapshot>("status", q);
      const scope =
        q.mode === "commit"
          ? { ...q, repo: s.repo, head: s.target, base: q.base ? s.base : "" }
          : { ...q, repo: s.repo };
      const n = restore ? await api<Notes>("load", scope) : notesRef.current;
      if (id !== serial.current) return;
      if (restore) checkedHashes.current.clear();
      if (s.repo !== queryRef.current.repo) {
        setAttachmentRequest(0);
        if (queryRef.current.repo) setNewSessionRequest(0);
      }
      if (restore || requestedPath) setFilter("");
      queryRef.current = scope;
      setQuery(scope);
      const nextSourceRepo = q.mode === "task" ? sourceRepo ?? taskSourceRepoRef.current : "";
      taskSourceRepoRef.current = nextSourceRepo;
      setTaskSourceRepo(nextSourceRepo);
      if (!nextSourceRepo) setSourceBranch(s.branch);
      setSnapshot(s);
      notesRef.current = n;
      setNotes(n);
      const preferred = requestedPath || (!restore ? selectionRef.current : "");
      const preferredExists = s.files.some((f) => f.path === preferred);
      const file =
        preserveSelection && preferredExists
          ? preferred
          : preferredExists
            ? preferred
            : s.files[0]?.path || "";
      setLineEdit((current) =>
        current && (current.repo !== s.repo || current.mode !== q.mode || current.path !== file)
          ? null
          : current,
      );
      if (requestedPath && !preferredExists && !preserveSelection)
        setToast(`No current working diff for ${requestedPath}`);
      const sameFile = !restore && selectionRef.current === file && preferredExists;
      selectionRef.current = file;
      setSelected(file);
      setOpen(false);
      if (restore) setRevisions(false);
      setSaved("Saved locally");
      if (q.mode !== "task")
        setRecent((r) => [s.repo, ...r.filter((p) => p !== s.repo)].slice(0, 8));
      await loadDiff(scope, file, sameFile);
    } catch (e) {
      if (id !== serial.current) return;
      fail(e);
      if (!queryRef.current.repo) {
        setPath(q.repo);
        setOpen(true);
      }
    } finally {
      if (id === serial.current) {
        loadingScope.current = false;
        setScopeLoading(false);
        setBusy(false);
      }
    }
  }

  useEffect(() => {
    api<{ repo: string; recent: string[] }>("preferences")
      .then((p) => {
        setRecent(p.recent);
        if (p.repo) return openProject(p.repo);
        setOpen(true);
      })
      .catch((e) => {
        fail(e);
        setOpen(true);
      })
      .finally(() => setInitializing(false));
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 2600);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (document.querySelector('[role="dialog"], dialog[open]')) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && ["o", "r", "1", "2", "d"].includes(e.key.toLowerCase())) {
        const k = e.key.toLowerCase();
        if (k === "d" && tabRef.current !== "agent") return;
        e.preventDefault();
        if (k === "o") {
          setPath(taskSourceRepoRef.current || queryRef.current.repo);
          setError("");
          setOpen(true);
        }
        if (k === "1") setTab("agent");
        if (k === "2") showChangesRef.current();
        if (k === "d") setSplitDiffOpen((openNow) => !openNow);
        if (k === "r" && queryRef.current.repo) void load(queryRef.current, false);
      }
      if (
        e.key === "/" &&
        fileSearch.current?.offsetParent &&
        !mod &&
        !(
          e.target instanceof HTMLElement &&
          (e.target.isContentEditable || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName))
        )
      ) {
        e.preventDefault();
        fileSearch.current.focus();
      }
      if (e.key === "Escape") setAnchor(null);
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = light ? "light" : "dark";
    localStorage.setItem("review-light", String(light));
  }, [light]);
  useEffect(() => localStorage.setItem("review-layout", layout), [layout]);
  useEffect(() => localStorage.setItem("split-diff-open", String(splitDiffOpen)), [splitDiffOpen]);
  useEffect(() => localStorage.setItem("split-diff-layout", dockLayout), [dockLayout]);

  useEffect(() => {
    if (tab !== "agent" || !splitDiffOpen || !agentScope.repo) return;
    const current = queryRef.current;
    if (agentScope.worktreePath && agentScope.baseCommit) {
      if (
        current.repo !== agentScope.worktreePath ||
        current.mode !== "task" ||
        current.base !== agentScope.baseCommit
      ) {
        void load(
          { repo: agentScope.worktreePath, mode: "task", base: agentScope.baseCommit },
          true,
          undefined,
          agentScope.repo,
        );
      }
    } else if (current.mode === "task" && current.repo !== agentScope.repo) {
      void load({ repo: agentScope.repo, mode: "working", base: "" }, true);
    }
  }, [tab, splitDiffOpen, agentScope.repo, agentScope.worktreePath, agentScope.baseCommit]);

  useEffect(() => {
    const mq = matchMedia("(max-width: 1060px)");
    const sync = () => setCompactReview(mq.matches);
    mq.addEventListener("change", sync);
    sync();
    return () => mq.removeEventListener("change", sync);
  }, []);

  const files =
    snapshot?.files.filter((f) =>
      [f.path, f.previousPath || ""].some((p) =>
        p.toLowerCase().includes(filter.toLowerCase()),
      ),
    ) || [];
  const fileIndex = files.findIndex((f) => f.path === selected);
  const status = snapshot?.files.find((f) => f.path === selected)?.status;
  const before =
    query.mode === "task" || query.mode === "commit"
      ? shortRef(snapshot?.base || "")
      : query.mode === "branch"
        ? `${query.base} · ${shortRef(snapshot?.base || "")}`
        : query.mode === "unstaged"
          ? "Index"
          : snapshot?.head
            ? "HEAD"
            : "Empty tree";
  const after =
    query.mode === "task"
      ? "Task worktree"
      : query.mode === "commit"
        ? shortRef(snapshot?.target || "")
        : query.mode === "branch"
          ? "HEAD"
          : query.mode === "staged"
            ? "Index"
            : "Working tree";
  const comparison =
    query.mode === "commit"
      ? `${snapshot?.base} → ${snapshot?.target}`
      : query.mode === "branch"
        ? `Merge base of ${query.base} (${snapshot?.base}) → HEAD`
        : `${before} → ${after}`;

  const reviewContext = useMemo(
    () =>
      snapshot && diff && selected
        ? {
            repo: snapshot.repo,
            branch: snapshot.branch,
            head: snapshot.head,
            comparison,
            path: selected,
            diff: patchPreview(diff),
          }
        : null,
    [snapshot, diff, selected, comparison],
  );

  const comments = notes.comments.filter((c) => c.path === selected);
  const active = notes.comments.filter((c) => !c.resolved);
  const panelSize = compactReview ? "compact" : "wide";
  const preference = panelPreferences[panelSize];
  const panel =
    (revealComment && (!!anchor || comments.length > 0)) ||
    (preference === null
      ? !compactReview || comments.length > 0 || !!notes.summary.trim()
      : preference === "open");

  function toggleReviewPanel() {
    const next = panel ? "hidden" : "open";
    localStorage.setItem(compactReview ? "review-panel-compact" : "review-panel", next);
    setPanelPreferences((current) => ({ ...current, [panelSize]: next }));
    setRevealComment(false);
  }

  function isViewed(filePath: string) {
    return (
      Object.hasOwn(notes.viewed, filePath) &&
      (!checkedHashes.current.has(filePath) ||
        checkedHashes.current.get(filePath) === notes.viewed[filePath])
    );
  }

  const viewed = snapshot?.files.filter((file) => isViewed(file.path)).length || 0;
  const selectedViewed = !!diff && notes.viewed[selected] === diff.hash;
  const stale = !!diff && Object.hasOwn(notes.viewed, selected) && !selectedViewed;

  async function openProject(folder: string, initialize = false) {
    setError("");
    setBusy(true);
    setPath(folder);
    setInitFolder("");
    try {
      const project = await api<{ repo: string; needsGit: boolean }>(
        initialize ? "project/init" : "project/open",
        { repo: folder },
      );
      if (project.needsGit) {
        setPath(project.repo);
        setInitFolder(project.repo);
        setOpen(true);
        return;
      }
      if (open) setTab("agent");
      await load({ repo: project.repo, mode: "working", base: "" });
    } catch (e) {
      fail(e);
      setOpen(true);
    } finally {
      setBusy(false);
    }
  }

  function reviewTask(filePath?: string, scope?: ReviewScope) {
    setTab("changes");
    const current = queryRef.current;
    if (scope?.worktreePath && scope.baseCommit) {
      const task = { repo: scope.worktreePath, mode: "task", base: scope.baseCommit };
      void load(
        task,
        current.repo !== task.repo || current.mode !== "task" || current.base !== task.base,
        filePath,
        scope.repo,
      );
    } else {
      const repo = scope?.repo || taskSourceRepoRef.current || current.repo;
      if (repo)
        void load(
          { repo, mode: "working", base: "" },
          current.mode !== "working" || current.repo !== repo,
          filePath,
        );
    }
  }

  function showChanges() {
    if (tab === "agent" && agentScope.repo && agentScope.repo === (taskSourceRepo || query.repo)) {
      reviewTask(undefined, agentScope);
    } else {
      setTab("changes");
      if (query.repo) void load(queryRef.current, false);
    }
  }
  const showChangesRef = useRef(showChanges);
  showChangesRef.current = showChanges;

  const inAgentTask =
    tab === "agent" &&
    agentScope.repo === (taskSourceRepo || query.repo) &&
    !!agentScope.worktreeBranch;
  const visibleBranch =
    tab === "agent"
      ? inAgentTask
        ? agentScope.worktreeBranch
        : sourceBranch
      : snapshot?.branch;
  const visibleHead = visibleBranch === snapshot?.branch ? snapshot?.head : "";

  async function pick() {
    try {
      const p = await api<string>("pick");
      if (p) await openProject(p);
    } catch (e) {
      fail(e);
    }
  }

  function choose(file: string) {
    if (file === selectionRef.current && diffRef.current) return;
    setLineEdit(null);
    selectionRef.current = file;
    setSelected(file);
    setError("");
    void loadDiff(queryRef.current, file);
  }

  function startComment(l: Line, side: string) {
    const line = side === "old" ? l.old : l.new;
    if (!line || !diff) return;
    setAnchor({ line, side, quote: l.text, hash: diff.hash });
    setDraft("");
    setRevealComment(true);
  }

  function addComment() {
    if (!draft.trim() || !anchor || !diff) return;
    changeNotes({
      ...notesRef.current,
      comments: [
        ...notesRef.current.comments,
        {
          id: crypto.randomUUID(),
          path: selected,
          line: anchor.line,
          side: anchor.side,
          quote: anchor.quote,
          body: draft.trim(),
          hash: anchor.hash,
          resolved: false,
        },
      ],
    });
    setAnchor(null);
    setDraft("");
  }

  function markViewed() {
    if (!diff) return;
    const next = { ...notesRef.current.viewed };
    if (selectedViewed) delete next[selected];
    else next[selected] = diff.hash;
    changeNotes({ ...notesRef.current, viewed: next });
  }

  function feedback() {
    const heading = `# Code review — ${(taskSourceRepo || snapshot?.repo)?.split("/").pop()}\n\nBranch: ${snapshot?.branch}\nHEAD: ${snapshot?.head}\nComparison: ${comparisons[query.mode]} (${comparison})`;
    return (
      heading +
      (notes.summary.trim() ? `\n\n## Summary\n\n${notes.summary.trim()}` : "") +
      "\n\n## Feedback\n\n" +
      (active.length
        ? active
            .map(
              (c, i) =>
                `${i + 1}. ${c.path}:${c.line} (${c.side === "old" ? "old" : "new"} side)\n\n   ${c.body.replace(/\n/g, "\n   ")}\n\n   Context: ${c.quote}\n   Diff fingerprint: ${c.hash}`,
            )
            .join("\n\n")
        : "No open comments.") +
      "\n"
    );
  }

  async function copy() {
    try {
      await api("copy", { text: feedback() });
      setToast("Feedback copied");
    } catch {
      try {
        await navigator.clipboard.writeText(feedback());
        setToast("Feedback copied");
      } catch (e) {
        fail(e);
      }
    }
  }

  async function download() {
    if (nativeWindow) {
      try {
        if (
          await api<boolean>("export", {
            path: `${snapshot?.repo.split("/").pop()}-review.md`,
            text: feedback(),
          })
        )
          setToast("Review exported");
      } catch (e) {
        fail(e);
      }
      return;
    }
    const u = URL.createObjectURL(new Blob([feedback()], { type: "text/markdown" }));
    const a = document.createElement("a");
    a.href = u;
    a.download = `${snapshot?.repo.split("/").pop()}-review.md`;
    a.click();
    URL.revokeObjectURL(u);
  }

  function handleLineEditSaved(message: string) {
    setToast(message);
    const current = queryRef.current;
    if (
      current.repo === (snapshot?.repo || query.repo) &&
      current.mode === query.mode &&
      current.base === query.base &&
      current.head === query.head &&
      selectionRef.current === selected
    ) {
      void load(current, false, selectionRef.current, undefined, true);
    }
  }

  return (
    <div className="app-shell">
      <Titlebar
        repoName={(taskSourceRepo || snapshot?.repo)?.split("/").pop() || ""}
        hasSnapshot={!!snapshot}
        visibleBranch={visibleBranch}
        visibleHead={visibleHead}
        tab={tab}
        changedCount={snapshot?.files.length || 0}
        splitDiffOpen={splitDiffOpen}
        light={light}
        onOpenRepo={() => {
          setPath(taskSourceRepo || query.repo);
          setError("");
          setOpen(true);
        }}
        onSelectAgent={() => setTab("agent")}
        onSelectChanges={showChanges}
        onSelectProviders={() => openProviders()}
        onToggleSplitDiff={() => setSplitDiffOpen((v) => !v)}
        onToggleTheme={() => setLight(!light)}
      />

      {initializing ? (
        <div className="workspace-loading" role="status">
          <RefreshCw size={16} className="rotating" />
          Opening workspace…
        </div>
      ) : (
        <div className="agent-stage" hidden={tab !== "agent"}>
          <AgentWorkspace
            key={taskSourceRepo || query.repo}
            repo={taskSourceRepo || query.repo}
            hasHead={!!snapshot?.head}
            branch={sourceBranch}
            onScope={setAgentScope}
            visible={tab === "agent"}
            providers={providers || []}
            provider={provider}
            onProvider={chooseProvider}
            onSetup={openProviders}
            newSessionRequest={newSessionRequest}
            onNewSessionOpened={() => setNewSessionRequest(0)}
            feedback={active.length || notes.summary.trim() ? feedback() : ""}
            reviewContext={reviewContext}
            attachmentRequest={attachmentRequest}
            onOpen={() => setOpen(true)}
            onChanges={(scope) => {
              const current = queryRef.current;
              if (!loadingScope.current && current.repo === (scope.worktreePath || scope.repo))
                void load(current, false);
            }}
            onReview={reviewTask}
          />
          {splitDiffOpen && snapshot && (
            <SplitDiffDock
              snapshot={snapshot}
              query={query}
              selected={selected}
              diff={diff}
              before={before}
              after={after}
              dockLayout={dockLayout}
              busy={busy}
              scopeLoading={scopeLoading}
              diffBusy={diffBusy}
              comments={comments}
              lineEdit={lineEdit}
              setLineEdit={setLineEdit}
              onSetDockLayout={setDockLayout}
              onRefresh={() => void load(query, false)}
              onCommit={() => setGitWorkflowOpen(true)}
              onExpand={showChanges}
              onClose={() => setSplitDiffOpen(false)}
              onSelectFile={choose}
              onStartComment={(l, side) => {
                startComment(l, side);
                setTab("changes");
              }}
              onShowComment={(commentId) => {
                setRevealComment(true);
                setAnchor(null);
                setTab("changes");
                requestAnimationFrame(() =>
                  document.getElementById(`comment-${commentId}`)?.focus(),
                );
              }}
              onLineEditSaved={handleLineEditSaved}
            />
          )}
        </div>
      )}

      {providerPage && (
        <div className="provider-page-container" hidden={tab !== "providers"}>
          {providerError && (
            <div role="alert" className="error-banner">
              <span>{providerError}</span>
              <button
                className="button"
                onClick={() => void loadProviders().catch(() => {})}
              >
                Retry
              </button>
            </div>
          )}
          {providers ? (
            <ProviderManager
              providers={providers}
              initialID={providerPage.id || provider}
              onSaved={loadProviders}
              onUse={useProvider}
              onClose={() => {
                setTab(providerPage.back);
                setProviderPage(null);
              }}
            />
          ) : (
            !providerError && (
              <div className="workspace-loading" role="status">
                Loading providers…
              </div>
            )
          )}
        </div>
      )}

      <ChangesWorkspace
        hidden={initializing || tab !== "changes"}
        snapshot={snapshot}
        query={query}
        taskSourceRepo={taskSourceRepo}
        files={files}
        fileIndex={fileIndex}
        selected={selected}
        status={status}
        diff={diff}
        before={before}
        after={after}
        filter={filter}
        fileSearchRef={fileSearch}
        layout={layout}
        panel={panel}
        busy={busy}
        scopeLoading={scopeLoading}
        diffBusy={diffBusy}
        error={error}
        notes={notes}
        comments={comments}
        activeComments={active}
        viewedCount={viewed}
        selectedViewed={selectedViewed}
        stale={stale}
        hasReviewContext={!!reviewContext}
        anchor={anchor}
        draft={draft}
        saved={saved}
        lineEdit={lineEdit}
        setLineEdit={setLineEdit}
        isViewed={isViewed}
        onBackToRepo={() => void load({ repo: taskSourceRepo, mode: "working", base: "" })}
        onChangeMode={(mode) => {
          if (mode === "commit") {
            setError("");
            setRevisions(true);
            return;
          }
          const base =
            mode === "branch"
              ? snapshot?.branches.find((b) => b === "main" || b === "master") ||
                snapshot?.branches[0] ||
                "HEAD"
              : "";
          void load({ repo: query.repo, mode, base });
        }}
        onOpenRevisions={() => {
          setError("");
          setRevisions(true);
        }}
        onChangeBaseBranch={(base) => void load({ ...query, base })}
        onChangeFilter={setFilter}
        onSelectFile={choose}
        onRefresh={() => void load(query, false)}
        onDismissError={() => setError("")}
        onAskAgent={() => {
          setAttachmentRequest((n) => n + 1);
          setTab("agent");
        }}
        onOpenGitWorkflow={() => setGitWorkflowOpen(true)}
        onCopyFeedback={copy}
        onSetLayout={setLayout}
        onToggleReviewPanel={toggleReviewPanel}
        onMarkViewed={markViewed}
        onStartComment={startComment}
        onShowComment={(id) => {
          setRevealComment(true);
          setAnchor(null);
          requestAnimationFrame(() => document.getElementById(`comment-${id}`)?.focus());
        }}
        onLineEditSaved={handleLineEditSaved}
        onReturnToAgent={() => setTab("agent")}
        onOpenRepo={() => setOpen(true)}
        onChangeSummary={(summary) => changeNotes({ ...notesRef.current, summary })}
        onChangeDraft={setDraft}
        onCancelAnchor={() => setAnchor(null)}
        onAddComment={addComment}
        onToggleResolve={(id) =>
          changeNotes({
            ...notesRef.current,
            comments: notesRef.current.comments.map((n) =>
              n.id === id ? { ...n, resolved: !n.resolved } : n,
            ),
          })
        }
        onDeleteComment={(id) =>
          changeNotes({
            ...notesRef.current,
            comments: notesRef.current.comments.filter((n) => n.id !== id),
          })
        }
        onRetrySave={() => changeNotes(notesRef.current)}
        onExportMarkdown={download}
      />

      {snapshot && (
        <GitWorkflow
          key={snapshot.repo}
          repo={snapshot.repo}
          scopeLabel={query.mode === "task" ? "Task worktree" : "Current checkout"}
          historicalReview={query.mode === "commit" || query.mode === "branch"}
          open={gitWorkflowOpen}
          onClose={() => setGitWorkflowOpen(false)}
          onMutation={(repo) => {
            if (queryRef.current.repo === repo)
              void load(queryRef.current, false, selectionRef.current, undefined, true);
          }}
        />
      )}

      {toast && (
        <div role="status" className="toast">
          <Check size={15} />
          {toast}
        </div>
      )}

      {revisions && (
        <ComparisonDialog
          query={query}
          busy={busy}
          error={error}
          close={() => {
            setRevisions(false);
            setError("");
          }}
          apply={(base, head) =>
            void load({ repo: query.repo, mode: "commit", base, head })
          }
        />
      )}

      {open && (
        <OpenProjectDialog
          nativeWindow={nativeWindow}
          path={path}
          initFolder={initFolder}
          recent={recent}
          busy={busy}
          error={error}
          onDismiss={() => {
            if (!busy) setOpen(false);
          }}
          onPick={pick}
          onChangePath={(v) => {
            setPath(v);
            setInitFolder("");
            setError("");
          }}
          onOpenProject={(folder, init) => void openProject(folder, init)}
          onConfigureProviders={() => openProviders()}
        />
      )}
    </div>
  );
}
