import { useEffect, useRef, useState } from "react";
import {
  Plus,
  ArrowUp,
  GitFork,
  BookOpen,
  FolderOpen,
  Square,
  GitCompareArrows,
  ChevronRight,
  X,
  LoaderCircle,
  Terminal,
  Search,
  Paperclip,
  FileDiff,
  Clock3,
} from "lucide-react";
import { api, isKeylessProvider } from "../../../shared/api/client";

import type { Provider } from "../../../entities/provider/model/types";
import { ComposerProviderPicker } from "../../../features/provider-picker/ui/ComposerProviderPicker";

type AgentEvent = {
  role: string;
  text: string;
  time: string;
  path?: string;
  providerName?: string;
};
type Session = {
  id: string;
  repo: string;
  provider: string;
  model: string;
  title: string;
  status: string;
  updated: string;
  worktreePath?: string;
  worktreeBranch?: string;
  baseCommit?: string;
  events?: AgentEvent[];
};
export type ReviewScope = Pick<Session, "repo" | "worktreePath" | "worktreeBranch" | "baseCommit">;
type ReviewContext = {
  repo: string;
  branch: string;
  head: string;
  comparison: string;
  path: string;
  diff: string;
};
type SessionDraft = {
  prompt: string;
  attachment: ReviewContext | null;
  isolated?: boolean;
  route?: { provider: string; model?: string };
};
const emptyDraft: SessionDraft = { prompt: "", attachment: null };
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const ordered = (items: Session[]) =>
  [...items].sort((a, b) => b.updated.localeCompare(a.updated));
const contextText = (context: ReviewContext) =>
  `--- Current review context ---\nRepository: ${context.repo}\nBranch: ${context.branch}\nHEAD: ${context.head}\nComparison: ${context.comparison}\nFile: ${context.path}\n\n\`\`\`diff\n${context.diff}\n\`\`\`\n--- End review context ---`;
const utf8Bytes = (text: string) => new TextEncoder().encode(text).length;

function MessageContent({ text }: { text: string }) {
  const segments = text.split(/(```[^\n]*\n[\s\S]*?\n```)/g);
  return (
    <>
      {segments.map((segment, index) => {
        const code = segment.match(/^```([^\n]*)\n([\s\S]*?)\n```$/);
        return code ? (
          <div className="agent-code-block" key={index}>
            {code[1] && <span>{code[1]}</span>}
            <pre>
              <code>{code[2]}</code>
            </pre>
          </div>
        ) : (
          <span key={index}>{segment}</span>
        );
      })}
    </>
  );
}

export function AgentWorkspace({
  repo,
  hasHead,
  branch,
  visible,
  feedback,
  onReview,
  onScope,
  onChanges,
  onOpen,
  reviewContext,
  attachmentRequest = 0,
  providers,
  provider,
  onProvider,
  onSetup,
  newSessionRequest,
  onNewSessionOpened,
}: {
  repo: string;
  hasHead: boolean;
  branch: string;
  visible: boolean;
  feedback: string;
  onReview: (path?: string, scope?: ReviewScope) => void;
  onScope: (scope: ReviewScope) => void;
  onChanges: (scope: ReviewScope) => void;
  onOpen: () => void;
  reviewContext?: ReviewContext | null;
  attachmentRequest?: number;
  providers: Provider[];
  provider: string;
  onProvider: (id: string) => void;
  onSetup: (id?: string) => void;
  newSessionRequest: number;
  onNewSessionOpened: () => void;
}) {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [id, setID] = useState("");
  const [session, setSession] = useState<Session | null>(null);
  const scopedSession = session || sessions.find((item) => item.id === id);
  const worktreePath = scopedSession?.worktreePath;
  const worktreeBranch = scopedSession?.worktreeBranch;
  const baseCommit = scopedSession?.baseCommit;
  useEffect(() => {
    onScope({ repo, worktreePath, worktreeBranch, baseCommit });
  }, [repo, worktreePath, worktreeBranch, baseCommit, onScope]);
  const [draft, setDraft] = useState<SessionDraft>(emptyDraft);
  const { prompt, attachment, route } = draft;
  const [search, setSearch] = useState("");
  const selectedByUser = useRef(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [revision, setRevision] = useState(0);
  const end = useRef<HTMLDivElement>(null);
  const onChangesRef = useRef(onChanges);
  onChangesRef.current = onChanges;
  const statuses = useRef<Record<string, string>>({});
  const generation = useRef(0);
  const searchInput = useRef<HTMLInputElement>(null);
  const promptInput = useRef<HTMLTextAreaElement>(null);
  const lastAttachmentRequest = useRef(attachmentRequest);
  const promptValue = useRef("");
  const draftKey = (sessionID: string) =>
    `agent-draft:${repo}:${sessionID || "new"}`;
  function saveDraft(next: SessionDraft, sessionID = id) {
    promptValue.current = next.prompt;
    setDraft(next);
    if (!next.prompt && !next.attachment && !next.route && next.isolated === undefined)
      localStorage.removeItem(draftKey(sessionID));
    else localStorage.setItem(draftKey(sessionID), JSON.stringify(next));
  }
  function updatePrompt(value: string) {
    saveDraft({ ...draft, prompt: value });
  }
  function readDraft(sessionID: string): SessionDraft {
    const stored = localStorage.getItem(draftKey(sessionID)) || "";
    try {
      const parsed = JSON.parse(stored) as Partial<SessionDraft>;
      if (typeof parsed?.prompt === "string")
        return {
          prompt: parsed.prompt,
          attachment: parsed.attachment || null,
          isolated: parsed.isolated === true,
          route:
            typeof parsed.route?.provider === "string"
              ? parsed.route
              : undefined,
        };
    } catch {}
    return { ...emptyDraft, prompt: stored, isolated: false };
  }
  function restoreDraft(sessionID: string) {
    const next = readDraft(sessionID);
    promptValue.current = next.prompt;
    setDraft(next);
  }
  const running = session?.status === "running";
  const isolated = draft.isolated === true;
  const workspace =
    session?.worktreePath || (id || !isolated || !hasHead ? repo : "");
  const active = sessions.find(
    (s) =>
      s.status === "running" &&
      workspace &&
      (s.worktreePath || s.repo) === workspace,
  );
  const providerID = route?.provider || session?.provider || provider;
  const currentProvider = providers.find((p) => p.id === providerID);
  const sessionProvider = providers.find((p) => p.id === session?.provider);
  const profileModel = currentProvider?.model || "";
  const selectedModel =
    route?.model !== undefined
      ? route.model || profileModel
      : (session?.provider === providerID && session.model) || profileModel;
  const ready =
    currentProvider &&
    (["codex", "claude"].includes(currentProvider.kind)
      ? currentProvider.ready
      : !!selectedModel &&
        (currentProvider.hasKey || isKeylessProvider(currentProvider)));
  function changeProvider(next: string) {
    if (next === providerID) return;
    onProvider(next);
    saveDraft({ ...draft, route: { provider: next } });
  }
  function changeModel(model: string) {
    saveDraft({ ...draft, route: { provider: providerID, model } });
  }
  const canAttachDiff = !!reviewContext?.diff && !!reviewContext.path;
  const taskText =
    prompt.trim() && attachment
      ? `${prompt.trim()}\n\n${contextText(attachment)}`
      : prompt.trim();
  const taskBytes = utf8Bytes(taskText);
  const taskTooLarge = taskBytes > 64000;
  const visibleSessions = sessions.filter((s) => {
    const term = search.trim().toLowerCase();
    return (
      !term ||
      `${s.title} ${s.provider} ${s.model} ${s.status} ${s.events?.map((event) => event.text).join(" ") || ""}`
        .toLowerCase()
        .includes(term)
    );
  });
  const toolCount =
    session?.events?.filter((event) => event.role === "tool").length || 0;
  const lastActivity = session?.updated
    ? new Date(session.updated).toLocaleString([], {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";
  useEffect(() => {
    restoreDraft(id);
  }, [repo, id]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (!visible || document.querySelector('[role="dialog"]')) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchInput.current?.focus();
        searchInput.current?.select();
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [visible]);
  function attachCurrentDiff() {
    if (!reviewContext?.diff || !reviewContext.path) return;
    saveDraft({ ...draft, attachment: reviewContext });
    requestAnimationFrame(() => promptInput.current?.focus());
  }
  function removeAttachedDiff() {
    saveDraft({ ...draft, attachment: null });
  }
  useEffect(() => {
    if (
      !attachmentRequest ||
      attachmentRequest === lastAttachmentRequest.current
    )
      return;
    lastAttachmentRequest.current = attachmentRequest;
    attachCurrentDiff();
  }, [attachmentRequest, reviewContext]);
  useEffect(() => {
    if (!repo) return;
    let alive = true;
    api<Session[]>("agent/sessions", { agent: { repo } })
      .then((list) => {
        if (!alive) return;
        const sorted = ordered(list);
        setSessions(sorted);
        sorted.forEach((s) => {
          statuses.current[s.id] = s.status;
        });
        if (sorted.length && !selectedByUser.current) {
          if (
            !promptValue.current.trim() &&
            !(localStorage.getItem(draftKey("")) || "").trim()
          ) {
            setLoading(true);
            setID(sorted[0].id);
          }
        }
      })
      .catch((e) => {
        if (alive) setError(message(e));
      });
    return () => {
      alive = false;
    };
  }, [repo]);
  useEffect(() => {
    if (!repo) return;
    let alive = true,
      pending = false;
    const epoch = ++generation.current;
    async function poll() {
      if (pending) return;
      pending = true;
      try {
        const [list, detail] = await Promise.all([
          api<Session[]>("agent/sessions", { agent: { repo } }),
          id
            ? api<Session>("agent/session", { agent: { id } })
            : Promise.resolve(null),
        ]);
        if (!alive || generation.current !== epoch) return;
        list.forEach((s) => {
          if (statuses.current[s.id] === "running" && s.status !== "running")
            onChangesRef.current(s);
          statuses.current[s.id] = s.status;
        });
        setSessions(ordered(list));
        setSession(detail);
        setLoading(false);
      } catch (e) {
        if (alive) {
          setError(message(e));
          setLoading(false);
        }
      } finally {
        pending = false;
      }
    }
    void poll();
    const timer = setInterval(() => void poll(), 1200);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [repo, id, revision]);
  useEffect(() => {
    if (visible) end.current?.scrollIntoView({ block: "end" });
  }, [session?.events?.length, session?.events?.at(-1)?.text, visible]);
  async function start(text = prompt) {
    if (!repo || !text.trim() || busy || loading || active) return;
    if (!ready) {
      onSetup(currentProvider?.id);
      return;
    }
    const attachedTask =
      text.trim() && attachment
        ? `${text.trim()}\n\n${contextText(attachment)}`
        : text.trim();
    if (utf8Bytes(attachedTask) > 64000) {
      setError(
        "Task is over the 64,000-byte limit. Shorten the prompt or remove the diff attachment.",
      );
      return;
    }
    setBusy(true);
    setError("");
    ++generation.current;
    try {
      const next = await api<Session>("agent/start", {
        agent: {
          repo,
          id,
          provider: providerID,
          model: route?.model,
          prompt: attachedTask,
          ...(id ? {} : { isolated: isolated && hasHead }),
        },
      });
      statuses.current[next.id] = "running";
      setSession(next);
      setID(next.id);
      localStorage.removeItem(draftKey(id));
      setDraft(emptyDraft);
      promptValue.current = "";
      setSessions((list) =>
        ordered([next, ...list.filter((s) => s.id !== next.id)]),
      );
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
      setRevision((value) => value + 1);
    }
  }
  function select(s: Session | null) {
    selectedByUser.current = true;
    ++generation.current;
    setSession(null);
    setID(s?.id || "");
    restoreDraft(s?.id || "");
    setError("");
    setLoading(!!s);
    setRevision((value) => value + 1);
  }
  useEffect(() => {
    if (newSessionRequest && repo) {
      select(null);
      const next = readDraft("");
      if (next.route && next.route.provider !== provider)
        saveDraft({ ...next, route: undefined }, "");
      promptInput.current?.focus();
      onNewSessionOpened();
    }
  }, [newSessionRequest, repo]);
  return (
    <div className="agent-workspace" hidden={!visible}>
      <aside className="agent-sidebar">
        <div className="agent-sidebar-header">
          <h2 className="pane-title">Sessions <span>{sessions.length}</span></h2>
          <button
            className="icon-button"
            aria-label="New agent session"
            disabled={busy}
            onClick={() => select(null)}
          >
            <Plus size={17} />
          </button>
        </div>
        <label className="session-search">
          <Search size={14} />
          <input
            ref={searchInput}
            aria-label="Search conversations"
            placeholder="Search conversations"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <kbd>⌘ K</kbd>
        </label>
        <div className="session-list">
          {visibleSessions.map((s) => (
            <button
              disabled={busy}
              key={s.id}
              className={`session-item ${id === s.id ? "selected" : ""}`}
              onClick={() => select(s)}
            >
              <span className={`session-dot ${s.status}`} />
              <span>
                <strong>{s.title}</strong>
                <small>
                  {providers.find((p) => p.id === s.provider)?.name ||
                    s.provider}{" "}
                  · {s.status}
                </small>
                {s.worktreeBranch && (
                  <span className="session-branch">
                    <GitFork size={10} />
                    {s.worktreeBranch}
                  </span>
                )}
              </span>
              <ChevronRight size={13} />
            </button>
          ))}
          {!sessions.length && (
            <p className="sidebar-empty">
              No sessions in this repository yet.
            </p>
          )}
          {sessions.length > 0 && !visibleSessions.length && (
            <p className="sidebar-empty">No conversations match “{search}”.</p>
          )}
        </div>
      </aside>
      <main className={`agent-main${!session && !loading ? " new-task" : ""}`}>
        <div className="agent-topbar">
          <div>
            <Terminal size={17} />
            <strong>{session?.title || "Agent workspace"}</strong>
            {session && (
              <span className={`agent-status ${session.status}`}>
                {running && <LoaderCircle size={12} className="rotating" />}
                {session.status}
              </span>
            )}
            {session && (
              <span className="agent-context-meta">
                <Clock3 size={12} /> {lastActivity}
                <span>·</span>
                {toolCount} tool {toolCount === 1 ? "step" : "steps"}
              </span>
            )}
            {session?.worktreeBranch && (
              <span className="agent-worktree-badge" aria-description={session.worktreePath}>
                {session.worktreeBranch}
              </span>
            )}
          </div>
          <button
            className="button"
            disabled={!repo || loading}
            onClick={() => onReview(undefined, session || undefined)}
          >
            <GitCompareArrows size={14} />
            Review changes
          </button>
        </div>
        {error && (
          <div className="error-banner" role="alert">
            <span>{error}</span>
            <button
              className="icon-button"
              aria-label="Dismiss agent error"
              onClick={() => setError("")}
            >
              <X size={14} />
            </button>
          </div>
        )}
        <div className="agent-content">
          <div className="agent-conversation">
            {!session && !loading ? (
              <div className="agent-welcome">
                <div className="task-project">
                  <FolderOpen size={13} />
                  <span>{repo.split("/").pop() || "Local workspace"}</span>
                  {repo && branch && (
                    <>
                      <span className="task-project-dot" aria-hidden="true">·</span>
                      <code>{branch}</code>
                    </>
                  )}
                </div>
                <h1>Start a task</h1>
                {repo && (
                  <p className="agent-welcome-sub">
                    Describe what to build, debug, or review — inspect live diffs side by side.
                  </p>
                )}
                {!repo && (
                  <button className="button primary" onClick={onOpen}>
                    Open repository
                  </button>
                )}
              </div>
            ) : loading ? (
              <div className="empty">
                <LoaderCircle size={24} className="rotating" />
                <p>Loading session…</p>
              </div>
            ) : (
              <div className="agent-messages">
                {session?.events?.map((event, index) =>
                  event.role === "tool" ? (
                    <details className="agent-tool" key={index}>
                      <summary>
                        <Terminal size={13} />
                        <span>{event.text.split("\n")[0].slice(0, 180)}</span>
                        <ChevronRight size={13} />
                      </summary>
                      <pre>{event.text}</pre>
                      {event.path && (
                        <button
                          className="agent-tool-diff"
                          aria-label={`View diff for ${event.path}`}
                          onClick={() => onReview(event.path, session || undefined)}
                        >
                          <GitCompareArrows size={13} />
                          View diff for {event.path}
                        </button>
                      )}
                    </details>
                  ) : (
                    <article
                      key={index}
                      className={`agent-message ${event.role}`}
                    >
                      <div className="agent-message-label">
                        {event.role === "user"
                          ? "You"
                          : event.role === "assistant"
                            ? event.providerName ||
                              sessionProvider?.name ||
                              "Agent"
                            : event.role === "error"
                              ? "Error"
                              : "Activity"}
                        <time>
                          {new Date(event.time).toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </time>
                      </div>
                      <div className="agent-message-text">
                        <MessageContent text={event.text} />
                      </div>
                    </article>
                  ),
                )}
                {running && (
                  <div className="agent-working">
                    <LoaderCircle size={14} className="rotating" />
                    Agent is working…
                  </div>
                )}
                <div ref={end} />
              </div>
            )}
          </div>
          <div className="agent-composer-area">
            {active && active.id !== id && (
              <button
                className="agent-active-link"
                onClick={() => select(active)}
              >
                An agent is working in this repository. Open its session
                <ChevronRight size={13} />
              </button>
            )}
            <div className="agent-composer">
              <textarea
                ref={promptInput}
                aria-label="Agent task"
                placeholder={
                  repo
                    ? session
                      ? "Continue this task…"
                      : "What should we build or fix?"
                    : "Open a repository to start"
                }
                disabled={!repo || running || busy || loading || !!active}
                value={prompt}
                onChange={(e) => updatePrompt(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                    e.preventDefault();
                    void start();
                  }
                }}
              />
              {attachment && (
                <div className="agent-attachment">
                  <details>
                    <summary>
                      <FileDiff size={14} />
                      <span>{attachment.path}</span>
                      <small>{attachment.comparison}</small>
                      <ChevronRight size={13} />
                    </summary>
                    <pre>{contextText(attachment)}</pre>
                  </details>
                  <button
                    aria-label="Remove attached diff"
                    onClick={removeAttachedDiff}
                  >
                    <X size={13} />
                  </button>
                </div>
              )}
              <div className="agent-composer-toolbar">
                <ComposerProviderPicker
                  providers={providers}
                  providerID={providerID}
                  model={selectedModel}
                  disabled={!visible || running || busy || loading}
                  onProvider={changeProvider}
                  onModel={changeModel}
                  onSetup={onSetup}
                />
                <button
                  className={`agent-attach-button ${attachment ? "active" : ""}`}
                  disabled={
                    !canAttachDiff || busy || running || loading || !!active
                  }
                  aria-label={
                    canAttachDiff
                      ? `${attachment ? "Refresh" : "Attach"} diff for ${reviewContext?.path}`
                      : "No current diff to attach"
                  }
                  onClick={attachCurrentDiff}
                >
                  <Paperclip size={13} />
                  {attachment ? "Refresh attached diff" : "Attach current diff"}
                </button>
                <div className="toolbar-spacer" />
                {running ? (
                  <button
                    className="button danger-soft"
                    disabled={busy}
                    onClick={async () => {
                      try {
                        await api("agent/cancel", { agent: { id } });
                      } catch (e) {
                        setError(message(e));
                      }
                    }}
                  >
                    <Square size={12} />
                    Stop agent
                  </button>
                ) : !ready ? (
                  <button
                    className="button primary"
                    onClick={() => onSetup(currentProvider?.id)}
                  >
                    {session && !currentProvider
                      ? "Choose a new provider"
                      : "Set up provider"}
                  </button>
                ) : (
                  <button
                    className="button primary"
                    disabled={
                      !repo ||
                      !prompt.trim() ||
                      taskTooLarge ||
                      busy ||
                      loading ||
                      !!active
                    }
                    onClick={() => void start()}
                  >
                    <ArrowUp size={16} />
                    {busy ? "Starting…" : "Send task"}
                  </button>
                )}
              </div>
            </div>
            <div className="agent-composer-caption">
              <span>
                {session &&
                  session.provider !== providerID &&
                  currentProvider && (
                    <strong className="agent-route-notice">
                      Continuing with {currentProvider.name} · Includes recent
                      conversation ·{" "}
                    </strong>
                  )}
                {currentProvider?.kind === "codex"
                  ? "Workspace sandbox · edits local files"
                  : currentProvider?.kind === "claude"
                    ? "File tools · edits local files"
                    : "API file tools · no shell execution"}{" "}
                · ⌘ Enter to send{taskBytes > 48000 && ` · ${taskBytes.toLocaleString()} / 64,000 bytes`}
              </span>
              {taskTooLarge && (
                <span role="alert" className="agent-task-limit">
                  Task exceeds 64,000 UTF-8 bytes. Shorten the task or remove the
                  diff attachment.
                </span>
              )}
              {feedback.trim() && <button
                disabled={
                  !repo ||
                  busy ||
                  running ||
                  loading ||
                  !!active ||
                  !feedback.trim()
                }
                onClick={() => {
                  const note = `Address the following review feedback. Preserve unrelated changes.\n\n${feedback}`;
                  updatePrompt(
                    [prompt.trim(), note].filter(Boolean).join("\n\n"),
                  );
                }}
              >
                Use review feedback
              </button>}
            </div>
            {!session && !loading && (
              <div className="new-task-options">
                <div className="agent-suggestions">
                  <button onClick={() => {
                    saveDraft({ ...draft, isolated: false, prompt: "Review working changes for bugs, regressions, and missing tests. Inspect the Git diff first, then report each finding with a file and line reference." });
                    promptInput.current?.focus();
                  }}>
                    <GitCompareArrows size={14} /> Review working changes
                  </button>
                  <button onClick={() => {
                    updatePrompt("Explore this repository and explain its architecture, main entry points, and how to run its tests.");
                    promptInput.current?.focus();
                  }}>
                    <BookOpen size={14} /> Explain this repository
                  </button>
                </div>
                {repo && hasHead && (
                  <label className="agent-isolation-choice">
                    <input
                      aria-label="Task isolation"
                      aria-description={`Start a separate branch from ${branch} for this task`}
                      type="checkbox"
                      checked={isolated}
                      onChange={(event) =>
                        saveDraft({ ...draft, isolated: event.target.checked })
                      }
                    />
                    <GitFork size={14} />
                    <span>
                      <strong>Use an isolated worktree</strong>
                    </span>
                  </label>
                )}
                {repo && !hasHead && (
                  <p className="agent-isolation-note">
                    This repository has no commit yet. New tasks use the current checkout.
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
