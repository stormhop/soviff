import { useShallow } from "zustand/react/shallow";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, X } from "lucide-react";
import { api, isKeylessProvider } from "../../../shared/api/client";
import { modelControls, useReadyProvidersModelsQueries } from "../../../shared/api/query-client";
import { registerFocusHandler } from "../../../shared/commands";
import { useRouterStore } from "../../../shared/router/hash-router";
import type { Provider } from "../../../entities/provider/model/types";
import {
  normalizeMode,
  type AttachmentChip,
} from "../../../entities/harness/model/types";
import type { Attachment, Thread, ThreadSnapshot } from "../../../entities/session/model/types";
import {
  selectRepoThreads,
  selectThreadSnapshot,
  useThreadsStore,
} from "../../../entities/session/model/threads-store";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import {
  useReviewStore,
  type ReviewContext,
  type ReviewScope,
} from "../../../entities/diff/model/review-store";
import { Composer } from "../../../features/composer/ui/Composer";
import { ThreadTimeline } from "../../../widgets/timeline/ui/ThreadTimeline";

export type { ReviewScope };

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
function scopeFromThread(
  t: Pick<Thread, "repo" | "worktree" | "branch" | "baseCommit">,
): ReviewScope {
  return {
    repo: t.repo,
    worktreePath: t.worktree || undefined,
    worktreeBranch: t.branch || undefined,
    baseCommit: t.baseCommit || undefined,
  };
}

export function AgentWorkspace({
  repo,
  hasHead,
  branch,
  visible,
  feedback,
  commentCount = 0,
  onReview,
  reviewContext,
  providers,
  onSetup,
  onOpenFile,
  onOpenInEditor,
  elapsedSeconds,
}: {
  repo: string;
  hasHead: boolean;
  branch: string;
  visible: boolean;
  feedback: string;
  commentCount?: number;
  onReview: (path?: string, scope?: ReviewScope) => void;
  reviewContext?: ReviewContext | null;
  providers: Provider[];
  onSetup: (id?: string) => void;
  onOpenFile?: (path: string) => void;
  onOpenInEditor?: () => void;
  elapsedSeconds: number;
}) {
  const id = useThreadsStore(s => s.activeThreadId);
  const loading = useThreadsStore(s => s.activeThreadLoading);
  const error = useThreadsStore(s => s.agentError);
  const {setActiveThreadId,setAgentError:setError,loadThread,hydrateSnapshot,getDraft,setDraft,clearDraft} = useThreadsStore.getState();
  const repoLoaded = useThreadsStore(s => s.loadedRepos[repo]);
  const userSelected = useThreadsStore(s => s.selectedByUserByRepo[repo]);
  const settings = useSettingsStore((s) => s.settings);
  const routeThreadId = useRouterStore((s) => s.route.screen === "agent" ? s.route.threadId : undefined);
  const updateSettings = useSettingsStore((s) => s.updateSettings);
  const setAgentScope = useReviewStore((s) => s.setAgentScope);

  const threads = useThreadsStore(useShallow(s => selectRepoThreads(s,repo)));
  const currentThread = useThreadsStore(s => s.threadsById[id] || null);
  const approvals = useThreadsStore(useShallow(s => (s.approvalIdsByThread[id] || []).map(k => s.approvalsById[k])));
  const turns = useThreadsStore(useShallow(s => (s.turnIdsByThread[id] || []).map(k => s.turnsById[k])));
  const checkpoints = useThreadsStore(useShallow(s => (s.checkpointIdsByThread[id] || []).map(k => s.checkpointsById[k])));
  const queue = useThreadsStore(s => s.queueByThread[id]);
  const hydrated = useThreadsStore(s => !!s.itemIdsByThread[id]);
  const hasMessages = useThreadsStore(s => Boolean(s.itemIdsByThread[id]?.length));
  const unreadSeq = useThreadsStore(s => s.threadsById[id]?.unread ? s.seqByThread[id] : 0);
  useEffect(() => {
    if (!id || !visible || !currentThread?.unread || !unreadSeq) return;
    const seq = unreadSeq;
    const markRead = () => {
      if (!document.hasFocus()) return;
      void api("thread/read", { id, readSeq: seq }).then(() => {
        useThreadsStore.setState((s) => {
          const t = s.threadsById[id];
          return t && (s.seqByThread[id] || 0) <= seq ? { threadsById: { ...s.threadsById, [id]: { ...t, unread: false } } } : {};
        });
      }).catch(() => {});
    };
    markRead();
    window.addEventListener("focus", markRead);
    return () => window.removeEventListener("focus", markRead);
  }, [id, visible, currentThread?.unread, unreadSeq]);
  const worktreePath = currentThread?.worktree || undefined;
  const worktreeBranch = currentThread?.branch || undefined;
  const baseCommit = currentThread?.baseCommit || undefined;

  const draft = useThreadsStore(useShallow(s => s.getDraft(repo,id)));
  const { prompt, attachment, route } = draft;
  const queued = useMemo(
    () => (queue || []).map((q) => ({ id: q.id, text: q.prompt })),
    [queue],
  );
  const [busy, setBusy] = useState(false);
  const promptInput = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    return registerFocusHandler("composer", () => promptInput.current?.focus());
  }, []);

  useEffect(() => {
    setAgentScope({ repo, worktreePath, worktreeBranch, baseCommit });
  }, [repo, worktreePath, worktreeBranch, baseCommit, setAgentScope]);

  useEffect(() => {
    if (!repo) return;
    if (!repoLoaded) return;
    if (routeThreadId) return;
    const activeBelongsToRepo = Boolean(id && currentThread?.repo === repo);
    if (activeBelongsToRepo) return;
    if (id && currentThread && currentThread.repo !== repo) {
      setActiveThreadId("");
      return;
    }
    if (!id && threads.length > 0 && !userSelected) {
      const existingDraft = getDraft(repo, "");
      if (!existingDraft.prompt.trim()) {
        setActiveThreadId(threads[0].id);
      }
    }
  }, [
    repo,
    id,
    threads,
    repoLoaded,
    currentThread,
    userSelected,
    routeThreadId,
    setActiveThreadId,
    getDraft,
  ]);

  useEffect(() => {
    if (!id) return;
    if (hydrated) return;
    void loadThread(id);
  }, [id, hydrated, loadThread]);

  const waitingApproval = currentThread?.status === "waiting_approval";
  const paused = currentThread?.status === "paused";
  const running =
    currentThread?.status === "running" ||
    currentThread?.status === "starting" ||
    waitingApproval;
  const isolated = draft.isolated ?? settings.worktree;
  const workspace = currentThread?.worktree || (id || !isolated || !hasHead ? repo : "");
  const active = threads.find(
    (s) =>
      (s.status === "running" || s.status === "starting" || s.status === "waiting_approval") &&
      workspace &&
      (s.worktree || s.repo) === workspace,
  );
  const providerID = route?.provider || currentThread?.provider || settings.provider;
  const currentProvider = providers.find((p) => p.id === providerID);
  const profileModel = currentProvider?.model || "";
  const selectedModel =
    route?.model !== undefined
      ? route.model || profileModel
      : (currentThread?.provider === providerID && currentThread.model) || profileModel;
  const modelCatalog = useReadyProvidersModelsQueries(providers, workspace || repo);
  const ready =
    currentProvider &&
    (["codex", "claude", "fake", "acp"].includes(currentProvider.kind)
      ? currentProvider.ready && !modelCatalog.modelAuthNeeded[providerID]
      : !!selectedModel && (currentProvider.hasKey || isKeylessProvider(currentProvider)));

  const turnSettings = { ...currentThread?.settings, ...draft.settings };
  const catalog = modelCatalog.catalogs[providerID];
  const codex = currentProvider?.kind === "codex";
  const controls = modelControls(currentProvider, catalog, selectedModel, turnSettings.effort || settings.effort);
  const catalogPending = codex && !catalog && modelCatalog.loadingModels[providerID];
  const turnModel = codex && controls.model ? controls.model : route?.model;
  const keepThreadSettings = codex && !catalog && currentThread?.provider === providerID && selectedModel === currentThread.model;
  const effectiveEffort = controls.effort ?? (keepThreadSettings ? turnSettings.effort : undefined);
  const requestedTier = turnSettings.serviceTier || controls.defaultTier;
  const serviceTier = controls.tiers.some((tier) => tier.id === requestedTier) ? requestedTier : "default";
  let sendTier: string | undefined;
  if (keepThreadSettings) sendTier = turnSettings.serviceTier;
  else if (controls.tiers.length || (codex && turnSettings.serviceTier)) sendTier = serviceTier;
  function updatePrompt(value: string) {
    setDraft(repo, id, { ...draft, prompt: value });
  }

  function selectProviderModel(nextProvider: string, nextModel: string) {
    if (nextProvider !== providerID) {
      void updateSettings({ provider: nextProvider });
    }
    setDraft(repo, id, { ...draft, route: { provider: nextProvider, model: nextModel } });
  }

  const canAttachDiff = !!reviewContext?.diff && !!reviewContext.path;
  const attachments = useMemo<Attachment[]>(() => [
    ...(attachment ? [{ kind: "diff", path: attachment.path, label: attachment.comparison, content: attachment.diff }] : []),
    ...(draft.attachments || []),
  ], [attachment, draft.attachments]);

  function addAttachment(value: Attachment, mentionPrompt?: string) {
    const current = getDraft(repo, id);
    const rest = (current.attachments || []).filter((a) => a.kind !== value.kind || a.path !== value.path || a.label !== value.label);
    const prompt = mentionPrompt === current.prompt ? current.prompt.replace(/@[^\s@]*$/, "") : current.prompt;
    setDraft(repo, id, { ...current, prompt, attachments: [...rest, value] });
  }

  const start = useCallback(
    async (text = prompt, allowWhileRunning = false, retryAttachments?: Attachment[]) => {
      if (!repo || !text.trim() || busy || loading || catalogPending) return;
      if (!allowWhileRunning && active) return;
      if (!ready) {
        onSetup(currentProvider?.id);
        return;
      }
      setBusy(true);
      setError("");
      try {
        const next = await api<ThreadSnapshot>("thread/send", {
          repo,
          id,
          provider: providerID,
          model: turnModel,
          prompt: text.trim(),
          attachments: retryAttachments ?? attachments,
          isolated: id ? false : isolated && hasHead,
          settings: {
            mode: normalizeMode((turnSettings.mode || settings.mode) as typeof settings.mode, currentProvider),
            effort: effectiveEffort,
            serviceTier: sendTier,
          },
        });
        hydrateSnapshot(next);
        if (!retryAttachments) clearDraft(repo, id);
        if (!allowWhileRunning) {
          setActiveThreadId(next.thread.id, true, repo);
          useRouterStore
            .getState()
            .navigate({ screen: "agent", threadId: next.thread.id }, { replace: true });
        }
      } catch (e) {
        setError(message(e));
      } finally {
        setBusy(false);
      }
    },
    [
      repo,
      prompt,
      busy,
      loading,
      active,
      ready,
      onSetup,
      currentProvider,
      attachments, turnSettings.mode, effectiveEffort, sendTier,
      id,
      providerID,
      turnModel,
      catalogPending,
      isolated,
      hasHead,
      settings.mode,
      hydrateSnapshot,
      clearDraft,
      setActiveThreadId,
      setError,
    ],
  );

  const continuePaused = useCallback(async () => {
    if (!id || busy) return;
    setBusy(true);
    setError("");
    try {
      const next = await api<ThreadSnapshot>("thread/continue", { id });
      hydrateSnapshot(next);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }, [id, busy, hydrateSnapshot, setError]);

  function attachCurrentDiff() {
    if (!reviewContext?.diff || !reviewContext.path) return;
    setDraft(repo, id, { ...draft, attachment: reviewContext });
    requestAnimationFrame(() => promptInput.current?.focus());
  }

  function removeAttachedDiff() {
    setDraft(repo, id, { ...draft, attachment: null });
  }

  const pendingApproval = approvals.find((a) => a.status === "pending") || null;

  const respondApproval = useCallback(
    async (approvalId: string, decision: "allow" | "deny" | "always") => {
      try {
        await api("approval/respond", { id: approvalId, decision });
        if (decision === "always") void useSettingsStore.getState().loadSettings();
      } catch (e) {
        setError(message(e));
      }
    },
    [setError],
  );

  useEffect(() => {
    if (!visible || !pendingApproval) return;
    function onKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === "TEXTAREA" ||
          target.tagName === "INPUT" ||
          target.isContentEditable);
      if (e.defaultPrevented || document.querySelector("dialog[open], .pop") || (inInput && (target !== promptInput.current || prompt.trim()))) return;
      if (e.key === "Enter" && target?.closest("button")) return;
      if (e.key === "Enter" && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        void respondApproval(pendingApproval!.id, "allow");
      } else if (e.key === "Escape") {
        e.preventDefault();
        void respondApproval(pendingApproval!.id, "deny");
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [visible, pendingApproval, prompt, respondApproval]);



  function select(t: Thread | null) {
    setError("");
    const targetId = t?.id || "";
    setActiveThreadId(targetId, true, repo);
    useRouterStore
      .getState()
      .navigate(targetId ? { screen: "agent", threadId: targetId } : { screen: "agent" });
  }

  return (
    <div className="agent-workspace" hidden={!visible}>
      <main className={`agent-main${!hydrated && !loading ? " new-task" : ""}`}>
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
        <div className="thread-wrap">
          <ThreadTimeline
            repoName={repo ? repo.split("/").pop() || "" : ""}
            branchName={branch}
            worktreeBranch={currentThread?.branch || undefined}
            modelName={selectedModel || currentProvider?.name || "Agent"}
            thread={currentThread}
            approvals={approvals}
            turns={turns}
            checkpoints={checkpoints}
            canRollback={!!currentProvider?.capabilities?.rollback}
            running={running}
            loading={loading}
            onPickStarter={(text) => {
              updatePrompt(text);
              requestAnimationFrame(() => promptInput.current?.focus());
            }}
            onOpenFile={(filePath) => {
              if (onOpenFile) onOpenFile(filePath);
              else onReview(filePath, currentThread ? scopeFromThread(currentThread) : undefined);
            }}
            onOpenInEditor={onOpenInEditor}
            onRespondApproval={(aid, decision) => void respondApproval(aid, decision)}
            onRetry={(turnId) => {
              const user = selectThreadSnapshot(useThreadsStore.getState(),id)?.items.find((it) => it.turnId === turnId && it.kind === "user_message");
              const payload = user?.payload as { text?: string; attachments?: Attachment[] } | undefined;
              if (payload?.text) void start(payload.text, false, payload.attachments || []);
            }}
          />
          {paused && (
            <div
              className="pause-strip"
            >
              <button
                type="button"
                className="agent-active-link"
                disabled={busy}
                onClick={() => void continuePaused()}
              >
                Continue paused thread
                <ChevronRight size={13} />
              </button>
            </div>
          )}
          {active && active.id !== id && (
            <div
              className="pause-strip"
            >
              <button className="agent-active-link" onClick={() => select(active)}>
                An agent is working in this repository. Open its session
                <ChevronRight size={13} />
              </button>
            </div>
          )}
          <Composer
            inputRef={promptInput}
            value={prompt}
            onChange={updatePrompt}
            onSend={() => {
              if (!ready) {
                onSetup(currentProvider?.id);
                return;
              }
              void start();
            }}
            onStop={async () => {
              if (!id) return;
              try {
                await api("thread/interrupt", { id });
              } catch (e) {
                setError(message(e));
              }
            }}
            running={running}
            waitingApproval={waitingApproval}
            disabled={!repo || busy || loading || catalogPending || (!!active && active.id !== id)}
            hasMessages={hasMessages}
            providers={providers}
            providerId={providerID}
            model={controls.model}
            onSelectModel={(pid, m) => {
              selectProviderModel(pid, m);
            }}
            modelCatalog={modelCatalog}
            supportedEfforts={controls.efforts}
            tiers={controls.tiers}
            serviceTier={serviceTier}
            onChangeTier={(next) => {
              setDraft(repo, id, { ...draft, settings: { ...draft.settings, serviceTier: next } });
            }}
            effort={effectiveEffort}
            onChangeEffort={(next) => {
              setDraft(repo, id, { ...draft, settings: { ...draft.settings, effort: next } });
            }}
            usage={currentThread?.usage}
            onCompact={
              id && currentProvider?.capabilities?.compact
                ? async () => {
                    try {
                      await api("thread/compact", { id });
                    } catch (e) {
                      setError(message(e));
                    }
                  }
                : undefined
            }
            mode={normalizeMode((turnSettings.mode || settings.mode) as typeof settings.mode, currentProvider)}
            onChangeMode={(next) => {
              const safe = normalizeMode(next, currentProvider);
              setDraft(repo, id, { ...draft, settings: { ...draft.settings, mode: safe } });
            }}
            isolated={Boolean(currentThread?.branch) || isolated}
            canIsolate={!hydrated && Boolean(repo && hasHead)}
            branchName={branch}
            onChangeIsolated={(next) => {
              setDraft(repo, id, { ...draft, isolated: next });
            }}
            elapsedSeconds={elapsedSeconds}
            repo={worktreePath || repo}
            onAttach={addAttachment}
            onAttachmentError={setError}
            attachments={attachments.map((a, index) => ({
              id: String(index),
              kind: a.kind === "review_comments" ? "comments" : a.kind as AttachmentChip["kind"],
              icon: a.kind === "review_comments" ? "message" : a.kind === "diff" ? "diff" : "file",
              label: a.path || a.label || a.kind,
            }))}
            onRemoveAttachment={(key) => {
              const index = Number(key);
              if (attachment && index === 0) removeAttachedDiff();
              else setDraft(repo, id, { ...draft, attachments: (draft.attachments || []).filter((_, i) => i !== index - (attachment ? 1 : 0)) });
            }}
            onAttachDiff={canAttachDiff ? attachCurrentDiff : undefined}
            onAttachComments={feedback.trim() ? () => addAttachment({ kind: "review_comments", label: "Review comments", content: feedback }) : undefined}
            diffFileCount={canAttachDiff ? 1 : 0}
            commentCount={commentCount}
            queued={queued}
            onQueue={(text) => {
              if (id) void start(text, true);
            }}
            onRemoveQueued={(qid) => {
              void api("queue/remove", { id: qid }).catch((e) => setError(message(e)));
            }}
            onOpenSettings={(id) => onSetup(id || currentProvider?.id)}
          />
        </div>
      </main>
    </div>
  );
}
