import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Check,
  ChevronDown,
  GitBranch,
  GitCommitHorizontal,
  Pencil,
  RefreshCw,
  Upload,
  X,
} from "lucide-react";
import { api } from "../../../shared/api/client";
import type { Diff } from "../../../entities/diff/model/types";
import { InlineLineEditor } from "../../inline-edit/ui/InlineLineEditor";

type GitFile = { path: string; status: string };
type GitState = {
  repo: string;
  branch: string;
  head: string;
  indexTree: string;
  author: string;
  staged: GitFile[];
  unstaged: GitFile[];
  remotes: string[];
  remoteURLs: Record<string, string[]>;
  preferredRemote: string;
  upstreamRemote: string;
  upstreamBranch: string;
  conflicted: boolean;
};
type Preview = {
  mode: "staged" | "unstaged";
  path: string;
  key: string;
  diff: Diff;
  canSelectHunks?: boolean;
};
type Result = { message: string };
type EditTarget = { start: number; rangeEnd: number; blankLine: boolean };
const pageSize = 240;

function draftKey(repo: string) {
  return `git-commit-draft:${repo}`;
}

export function GitWorkflow({
  repo,
  scopeLabel,
  historicalReview,
  open,
  onClose,
  onMutation,
}: {
  repo: string;
  scopeLabel: string;
  historicalReview: boolean;
  open: boolean;
  onClose: () => void;
  onMutation: (repo: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const unstagedTab = useRef<HTMLButtonElement>(null);
  const stagedTab = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const requestID = useRef(0);
  const refreshID = useRef(0);
  const stateEpoch = useRef(0);
  const initialized = useRef(false);
  const stateRef = useRef<GitState | null>(null);
  const previewLoading = useRef("");
  const previewFailed = useRef("");
  const lastBranch = useRef("");
  const remoteManuallySelected = useRef(false);
  const selectedRemote = useRef("");
  const destinationManuallyEdited = useRef(false);
  const [state, setState] = useState<GitState | null>(null);
  const [selectedMode, setSelectedMode] = useState<"staged" | "unstaged">("staged");
  const [selectedPath, setSelectedPath] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewPage, setPreviewPage] = useState(0);
  const [editTarget, setEditTarget] = useState<EditTarget | null>(null);
  const [message, setMessage] = useState("");
  const [authorName, setAuthorName] = useState("");
  const [authorEmail, setAuthorEmail] = useState("");
  const [remote, setRemote] = useState("");
  const [remoteName, setRemoteName] = useState("origin");
  const [remoteURL, setRemoteURL] = useState("");
  const [destination, setDestination] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [result, setResult] = useState("");
  const mounted = useRef(false);
  const editScope = useRef({ repo, mode: selectedMode, path: selectedPath, hash: preview?.diff.hash || "" });
  editScope.current = { repo, mode: selectedMode, path: selectedPath, hash: preview?.diff.hash || "" };

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) {
      element.showModal();
      closeButton.current?.focus();
    } else if (!open && element.open) {
      element.close();
    }
  }, [open]);

  const refresh = useCallback(async (announce = false) => {
    const id = ++refreshID.current;
    requestID.current++;
    previewLoading.current = "";
    previewFailed.current = "";
    setPreview(null);
    setPreviewPage(0);
    setLoading(true);
    if (announce) {
      setError("");
      previewFailed.current = "";
    }
    try {
      const next = await api<GitState>("git/state", { repo });
      if (id !== refreshID.current) return null;
      const firstLoad = !initialized.current;
      const branchChanged = initialized.current && lastBranch.current !== next.branch;
      initialized.current = true;
      const previous = stateRef.current;
      if (previous && (previous.head !== next.head || previous.indexTree !== next.indexTree || previous.branch !== next.branch)) {
        requestID.current++;
        previewLoading.current = "";
        previewFailed.current = "";
        setPreview(null);
      }
      stateRef.current = next;
      stateEpoch.current++;
      setState(next);
      if (branchChanged) {
        remoteManuallySelected.current = false;
        destinationManuallyEdited.current = false;
      }
      const chosenRemote = !branchChanged && remoteManuallySelected.current && next.remotes.includes(selectedRemote.current)
        ? selectedRemote.current
        : next.preferredRemote && next.remotes.includes(next.preferredRemote)
          ? next.preferredRemote
          : next.upstreamRemote && next.remotes.includes(next.upstreamRemote)
            ? next.upstreamRemote
            : next.remotes.length === 1
              ? next.remotes[0]
              : "";
      selectedRemote.current = chosenRemote;
      setRemote(chosenRemote);
      setDestination((current) => {
        if (!branchChanged && destinationManuallyEdited.current && current) return current;
        return chosenRemote && chosenRemote !== next.upstreamRemote
          ? next.branch
          : next.upstreamBranch || next.branch || "";
      });
      lastBranch.current = next.branch;
      if (firstLoad) setSelectedMode(next.staged.length ? "staged" : "unstaged");
      if (announce) setResult("Git status reloaded");
      return next;
    } catch (e) {
      if (id === refreshID.current)
        setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      if (id === refreshID.current) setLoading(false);
    }
  }, [repo]);

  useEffect(() => {
    requestID.current++;
    refreshID.current++;
    initialized.current = false;
    stateRef.current = null;
    lastBranch.current = "";
    remoteManuallySelected.current = false;
    selectedRemote.current = "";
    destinationManuallyEdited.current = false;
    setState(null);
    setSelectedMode("staged");
    setSelectedPath("");
    setPreview(null);
    setPreviewPage(0);
      setEditTarget(null);
    previewLoading.current = "";
    previewFailed.current = "";
    setMessage(localStorage.getItem(draftKey(repo)) || "");
    setRemote("");
    setDestination("");
    setResult("");
    setError("");
    return () => {
      requestID.current++;
      refreshID.current++;
    };
  }, [repo, refresh]);

  useEffect(() => {
    if (open) void refresh();
  }, [open, refresh]);

  useEffect(() => {
    if (message) localStorage.setItem(draftKey(repo), message);
    else localStorage.removeItem(draftKey(repo));
  }, [repo, message]);

  const files = selectedMode === "staged" ? state?.staged || [] : state?.unstaged || [];

  const loadPreview = useCallback(async (mode: "staged" | "unstaged", path: string, current: GitState) => {
    const key = JSON.stringify([mode, path, current.head, current.indexTree, current.branch, stateEpoch.current]);
    if (previewLoading.current === key) return;
    const id = ++requestID.current;
    previewLoading.current = key;
    setPreview(null);
    setPreviewPage(0);
    try {
      const response = await api<Diff & { canSelectHunks?: boolean }>("git/preview", {
        repo,
        mode,
        path,
        expectedHead: current.head,
        expectedIndex: current.indexTree,
        expectedBranch: current.branch,
      });
      if (id !== requestID.current) return;
      previewFailed.current = "";
      setPreview({ mode, path, key, diff: response, canSelectHunks: response.canSelectHunks });
    } catch (e) {
      if (id === requestID.current) {
        previewFailed.current = key;
        setError(e instanceof Error ? e.message : String(e));
      }
    } finally {
      if (previewLoading.current === key) previewLoading.current = "";
    }
  }, [repo]);

  useEffect(() => {
    if (!state || loading) return;
    const available = selectedMode === "staged" ? state.staged : state.unstaged;
    if (selectedPath && available.some((file) => file.path === selectedPath)) {
      const key = JSON.stringify([selectedMode, selectedPath, state.head, state.indexTree, state.branch, stateEpoch.current]);
      if (preview?.key !== key && previewLoading.current !== key && previewFailed.current !== key)
        void loadPreview(selectedMode, selectedPath, state);
      return;
    }
    const next = available[0]?.path || "";
    requestID.current++;
    previewLoading.current = "";
    previewFailed.current = "";
    setSelectedPath(next);
    setPreview(null);
    setEditTarget(null);
    if (next) void loadPreview(selectedMode, next, state);
  }, [state, loading, selectedMode, selectedPath, preview, loadPreview]);

  const guard = useMemo(() => ({
    expectedHead: state?.head || "",
    expectedIndex: state?.indexTree || "",
    expectedBranch: state?.branch || "",
  }), [state]);

  async function index(mode: "staged" | "unstaged", path: string, hunkIndex?: number) {
    if (!state || !preview || preview.path !== path || preview.mode !== mode) return;
    setBusy(true);
    setError("");
    setResult("");
    try {
      const response = await api<Result>("git/index", {
        repo,
        mode,
        path,
        hash: preview.diff.hash,
        ...(hunkIndex === undefined ? {} : { hunkIndex }),
        ...guard,
      });
      setResult(response.message);
      onMutation(repo);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  async function commit() {
    if (!canCommit()) return;
    setBusy(true);
    setError("");
    setResult("");
    try {
      const response = await api<Result>("git/commit", {
        repo,
        message: message.trim(),
        authorName: state?.author ? "" : authorName.trim(),
        authorEmail: state?.author ? "" : authorEmail.trim(),
        ...guard,
      });
      setResult(response.message);
      onMutation(repo);
      setMessage("");
      setAuthorName("");
      setAuthorEmail("");
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  function canCommit() {
    const hasIdentity = !!state?.author || (!!authorName.trim() && /^[^\s<>@]+@[^\s<>@]+$/.test(authorEmail.trim()));
    return !!state && !busy && state.staged.length > 0 && !!message.trim() && !state.conflicted && hasIdentity;
  }

  async function addRemote() {
    if (!state || busy || !remoteName.trim() || !remoteURL.trim()) return;
    setBusy(true);
    setError("");
    setResult("");
    try {
      const name = remoteName.trim();
      await api("git/remote", { repo, remote: name, remoteURL: remoteURL.trim(), ...guard });
      selectedRemote.current = name;
      remoteManuallySelected.current = true;
      setRemoteURL("");
      setResult(`Added remote ${name}`);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  async function push() {
    if (!state || !remote || !destination.trim()) return;
    setBusy(true);
    setError("");
    setResult("");
    try {
      const response = await api<Result>("git/push", {
        repo,
        remote,
        destination: destination.trim(),
        expectedHead: state.head,
        expectedBranch: state.branch,
        expectedRemoteURLs: state.remoteURLs[remote] || [],
      });
      setResult(response.message);
      onMutation(repo);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  function chooseMode(mode: "staged" | "unstaged") {
    if (selectedMode === mode) return;
    setError("");
    previewFailed.current = "";
    requestID.current++;
    previewLoading.current = "";
    setPreview(null);
    setSelectedMode(mode);
    setEditTarget(null);
  }

  function chooseFile(path: string) {
    if (!state) return;
    setError("");
    const key = JSON.stringify([selectedMode, path, state.head, state.indexTree, state.branch, stateEpoch.current]);
    if (selectedPath === path) {
      if (preview?.key === key || previewLoading.current === key) return;
      previewFailed.current = "";
      void loadPreview(selectedMode, path, state);
      return;
    }
    requestID.current++;
    previewLoading.current = "";
    previewFailed.current = "";
    setPreview(null);
    setEditTarget(null);
    setSelectedPath(path);
  }

  const hunkIndices = useMemo(() =>
    preview?.diff.lines.flatMap((line, index) => line.kind === "hunk" ? [index] : []) || [],
  [preview]);
  const totalPages = preview ? Math.max(1, Math.ceil(preview.diff.lines.length / pageSize)) : 1;
  const visibleLines = preview?.diff.lines.slice(previewPage * pageSize, (previewPage + 1) * pageSize) || [];
  const firstEditableAdd = visibleLines.findIndex((line) => line.kind === "add" && line.new > 0);
  const primaryEditLine = selectedMode === "unstaged" && preview?.diff.canEdit
    ? firstEditableAdd >= 0
      ? firstEditableAdd
      : visibleLines.findIndex((line) => line.kind === "context" && line.new > 0)
    : -1;

  function editRangeEnd(localIndex: number, start: number) {
    let end = start;
    for (let i = localIndex + 1; i < visibleLines.length; i++) {
      const line = visibleLines[i];
      if (line.kind === "hunk") break;
      if ((line.kind === "context" || line.kind === "add") && line.new > 0) end = Math.max(end, line.new);
    }
    return Math.min(start + 199, end);
  }

  return (
    <dialog
      ref={dialog}
      className="git-workflow-dialog"
      aria-labelledby="git-workflow-title"
      data-testid="git-workflow"
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) dialog.current?.close();
      }}
    >
      <div className="git-workflow-shell">
        <header className="git-workflow-heading">
          <div>
            <strong id="git-workflow-title"><GitBranch size={15} /> Commit &amp; push</strong>
            <small aria-description={state?.head || undefined}>{scopeLabel} · {loading ? "Loading Git status…" : `${state?.branch || "Detached HEAD"} · ${state?.head.slice(0, 7) || "No commits yet"}`}</small>
          </div>
          <div className="git-heading-actions">
            <button className="icon-button" aria-label="Reload Git status" data-testid="git-reload" disabled={busy || loading} onClick={() => void refresh(true)}>
              <RefreshCw size={14} className={loading ? "rotating" : ""} />
            </button>
            <button ref={closeButton} className="icon-button" aria-label="Close Git workflow" data-testid="git-close" onClick={() => dialog.current?.close()}>
              <X size={15} />
            </button>
          </div>
        </header>

        <div className="git-workflow-main">
          <section className="git-workflow-files">
            <div className="git-file-tabs" role="tablist" aria-label="Git file state">
              {(["unstaged", "staged"] as const).map((mode) => (
                <button
                  key={mode}
                  ref={mode === "unstaged" ? unstagedTab : stagedTab}
                  role="tab"
                  id={`git-tab-${mode}`}
                  aria-controls="git-state-files"
                  aria-selected={selectedMode === mode}
                  tabIndex={selectedMode === mode ? 0 : -1}
                  className={selectedMode === mode ? "active" : ""}
                  data-testid={`git-tab-${mode}`}
                  onClick={() => chooseMode(mode)}
                  onKeyDown={(event) => {
                    let next = mode;
                    switch (event.key) {
                      case "ArrowLeft":
                      case "ArrowRight": next = mode === "unstaged" ? "staged" : "unstaged"; break;
                      case "Home": next = "unstaged"; break;
                      case "End": next = "staged"; break;
                      default: return;
                    }
                    event.preventDefault();
                    const target = next === "unstaged" ? unstagedTab : stagedTab;
                    target.current?.focus();
                    chooseMode(next);
                  }}
                >
                  {mode === "unstaged" ? "Unstaged" : "Staged"} <span>{state?.[mode].length ?? "—"}</span>
                </button>
              ))}
            </div>
            <div className="git-file-list" id="git-state-files" role="tabpanel" aria-labelledby={`git-tab-${selectedMode}`}>
              {loading && !state ? <div className="sidebar-empty" role="status">Loading Git status…</div> : files.map((file) => (
                <div className={`git-file-row ${selectedPath === file.path ? "active" : ""}`} key={file.path}>
                  <button className="git-file-select" data-testid={`git-file-${selectedMode}`} aria-current={selectedPath === file.path ? "true" : undefined} disabled={busy} onClick={() => chooseFile(file.path)}>
                    <span className={`file-status status-${file.status}`}>{file.status}</span>
                    <span>{file.path}</span>
                  </button>
                  <button className="git-file-action" data-testid={selectedMode === "unstaged" ? "git-stage-file" : "git-unstage-file"} aria-label={`${selectedMode === "unstaged" ? "Stage" : "Unstage"} ${file.path}`} disabled={busy || !preview || preview.path !== file.path || preview.mode !== selectedMode} onClick={() => void index(selectedMode, file.path)}>
                    {selectedMode === "unstaged" ? <ArrowDownToLine size={14} /> : <ArrowUpFromLine size={14} />}
                  </button>
                </div>
              ))}
              {!loading && state && files.length === 0 && <div className="sidebar-empty">No {selectedMode} files</div>}
            </div>
          </section>

          <section className="git-workflow-preview" aria-label="Selected file diff">
            <div className="git-preview-title">
              <strong>{selectedPath || "Select a file"}</strong>
              {preview && <span>{preview.diff.added ? `+${preview.diff.added}` : ""}{preview.diff.deleted ? ` −${preview.diff.deleted}` : ""}</span>}
            </div>
            {preview?.diff.metadata?.map((line, i) => <div className="git-preview-meta" key={`meta-${i}`}>{line}</div>)}
              {preview?.diff.binary ? <div className="git-preview-empty">Binary file changed.</div> : preview ? (
              <>
                <div className="git-preview-diff" data-testid="git-diff-preview">
                  {visibleLines.map((line, i) => {
                    const index = previewPage * pageSize + i;
                    if (line.kind === "hunk") {
                      return (
                        <div className="git-preview-hunk" key={`line-${index}`}>
                          <code>{line.text}</code>
                          {preview.canSelectHunks && (
                            <button
                              className="button"
                              data-testid={selectedMode === "unstaged" ? "git-stage-hunk" : "git-unstage-hunk"}
                              disabled={busy}
                              onClick={() => void indexAction(hunkIndices.indexOf(index))}
                            >
                              {selectedMode === "unstaged" ? "Stage hunk" : "Unstage hunk"}
                            </button>
                          )}
                        </div>
                      );
                    }
                    const selectableLine = selectedMode === "unstaged" && preview.diff.canEdit && (line.kind === "add" || line.kind === "context") && line.new > 0;
                    const editingLine = editTarget?.start === line.new && selectedMode === "unstaged";
                    return (
                      <Fragment key={`line-${index}`}>
                        <div className={`git-preview-line ${line.kind}`}>
                          <span>{line.kind === "add" ? "+" : line.kind === "delete" ? "−" : " "}</span>
                          <code>{line.text || " "}</code>
                          {selectableLine && (
                            <button
                              className={`working-line-edit ${i === primaryEditLine ? "is-primary" : ""}`}
                              data-testid="edit-working-line"
                              aria-label={`Edit working line ${line.new}`}
                              disabled={busy}
                              onClick={() => setEditTarget({ start: line.new, rangeEnd: editRangeEnd(i, line.new), blankLine: line.text === "" || line.text === "\r" })}
                            >
                              <Pencil size={12} />
                            </button>
                          )}
                        </div>
                        {editingLine && (
                          <InlineLineEditor
                            key={`editor-${editTarget.start}`}
                            repo={repo}
                            mode="unstaged"
                            path={selectedPath}
                            hash={preview.diff.hash}
                            start={editTarget.start}
                            rangeEnd={editTarget.rangeEnd}
                            indexPreview
                            blankLine={editTarget.blankLine}
                            onCancel={() => setEditTarget(null)}
                            onSaved={(message) => {
                              if (!mounted.current) return;
                              setResult(message);
                              const current = editScope.current;
                              if (
                                current.repo === repo &&
                                current.mode === "unstaged" &&
                                current.path === selectedPath &&
                                current.hash === preview.diff.hash
                              ) {
                                onMutation(repo);
                                void refresh();
                              }
                            }}
                          />
                        )}
                      </Fragment>
                    );
                  })}
                </div>
                {totalPages > 1 && <div className="git-preview-pages">
                  <button className="button" data-testid="git-diff-previous-page" disabled={!previewPage} onClick={() => setPreviewPage((page) => page - 1)}>Previous</button>
                  <span>{previewPage + 1} / {totalPages}</span>
                  <button className="button" data-testid="git-diff-next-page" disabled={previewPage + 1 >= totalPages} onClick={() => setPreviewPage((page) => page + 1)}>Next</button>
                </div>}
              </>
            ) : <div className="git-preview-empty">{selectedPath ? "Loading diff…" : "Choose a staged or unstaged file to inspect its diff."}</div>}
          </section>

          <section className="git-commit-section" aria-label="Commit and push actions">
            <div className="git-section-label"><GitCommitHorizontal size={14} /> Commit</div>
            <small className="git-author">{state?.author ? `Commit identity: ${state.author}` : "Git commit author is not configured"}</small>
            {state && !state.author && <div className="git-commit-identity">
              <label>
                Name for this commit
                <input
                  aria-label="Git author name"
                  autoComplete="name"
                  value={authorName}
                  disabled={busy}
                  onChange={(event) => setAuthorName(event.target.value)}
                />
              </label>
              <label>
                Email for this commit
                <input
                  aria-label="Git author email"
                  type="email"
                  autoComplete="email"
                  value={authorEmail}
                  disabled={busy}
                  onChange={(event) => setAuthorEmail(event.target.value)}
                />
              </label>
              <small>Used for this commit only.</small>
            </div>}
            {historicalReview && <p className="git-scope-note">This view shows a comparison. Git actions target the current checkout on {state?.branch || "Detached HEAD"}.</p>}
            <textarea
              aria-label="Commit message"
              data-testid="git-commit-message"
              placeholder="Describe the staged changes"
              value={message}
              disabled={busy}
              onChange={(event) => setMessage(event.target.value)}
              onKeyDown={(event) => {
                if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                  event.preventDefault();
                  if (canCommit()) void commit();
                }
              }}
            />
            <button className="button primary git-commit-button" data-testid="git-commit" disabled={!canCommit()} onClick={() => void commit()}>
              <GitCommitHorizontal size={14} /> Commit staged changes
            </button>
            {state?.conflicted && <p className="git-scope-note">Resolve and stage the conflicting files before committing.</p>}

            <div className="git-section-label git-push-label"><Upload size={14} /> Push</div>
            <details className="git-push-options" open>
              <summary><span>Destination</span><ChevronDown size={14} /></summary>
              {state && state.remotes.length === 0 ? (
                <form onSubmit={(event) => { event.preventDefault(); void addRemote(); }}>
                  <p className="git-scope-note">Connect a remote repository to push this branch.</p>
                  <label>Remote name<input value={remoteName} disabled={busy} onChange={(event) => setRemoteName(event.target.value)} /></label>
                  <label>Remote URL<input value={remoteURL} disabled={busy} placeholder="SSH or HTTPS URL" spellCheck={false} onChange={(event) => setRemoteURL(event.target.value)} /></label>
                  <button className="button" disabled={busy || !remoteName.trim() || !remoteURL.trim()}>Add remote</button>
                </form>
              ) : (
              <label>
                Remote
                <select aria-label="Push remote" data-testid="git-push-remote" value={remote} disabled={busy || !state?.remotes.length} onChange={(event) => {
                  const nextRemote = event.target.value;
                  remoteManuallySelected.current = true;
                  selectedRemote.current = nextRemote;
                  setRemote(nextRemote);
                  if (!destinationManuallyEdited.current && state)
                    setDestination(nextRemote && nextRemote !== state.upstreamRemote ? state.branch : state.upstreamBranch || state.branch || "");
                }}>
                  <option value="">Choose remote</option>
                  {state?.remotes.map((name) => <option key={name} value={name}>{name}{name === state.preferredRemote ? " · preferred" : name === state.upstreamRemote ? " · upstream" : ""}</option>)}
                </select>
              </label>
              )}
              <label>
                Destination branch
                <input aria-label="Push destination branch" data-testid="git-push-destination" value={destination} disabled={busy} placeholder="feature/my-change" onChange={(event) => {
                  destinationManuallyEdited.current = true;
                  setDestination(event.target.value);
                }} />
              </label>
              {!!state?.remoteURLs?.[remote]?.length && <div className="git-remote-urls" data-testid="git-push-urls">
                <span>Push URL{state.remoteURLs[remote].length > 1 ? "s" : ""}</span>
                {state.remoteURLs[remote].map((url) => <code key={url}>{url}</code>)}
              </div>}
            </details>
            {!state?.branch && <p className="git-scope-note">Check out a branch before pushing.</p>}
            <button className="button git-push-only" data-testid="git-push" disabled={busy || !remote || !destination.trim() || !state?.head || !state.branch} onClick={() => void push()}>
              <Upload size={14} /> Push current commit
            </button>
            {busy && <div className="git-workflow-status" role="status"><RefreshCw size={13} className="rotating" /> Updating Git…</div>}
            {result && !busy && <div className="git-workflow-result" role="status"><Check size={13} /> {result}</div>}
            {error && <div className="git-workflow-error" role="alert"><span>{error}</span><button className="button" disabled={busy} onClick={() => void refresh(true)}>Reload</button></div>}
          </section>
        </div>
      </div>
    </dialog>
  );

  function indexAction(hunkIndex?: number) {
    if (!selectedPath) return;
    return index(selectedMode, selectedPath, hunkIndex);
  }
}
