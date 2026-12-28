import { trackChatHeight } from "../../../shared/lib/pane-size";
import type { Team } from "../../../entities/session/model/generated";
import { TeamWorkers, latestTeamWork } from "./TeamWorkers";
import { msg } from "../../../shared/i18n/use-translate";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  Circle,
  Clock3,
  ExternalLink,
  Loader2,
  MoreHorizontal,
  Settings2,
  Shield,
  Square,
  SquareTerminal,
  Trash2,
  X,
} from "lucide-react";
import {
  approveWorkerPrompt,
  clearFailedWorkers,
  stopBackgroundTask,
  stopWorker,
  useQueuedTasks,
  useWorkers,
  useTeamApprovalVisibilityStore,
  type QueuedTask,
  type Worker,
  type WorkerAction,
} from "../../../shared/api/orchestration";
import { openSettingsScreen } from "../../../entities/workspace/model/workspace-actions";
import { api } from "../../../shared/api/client";
import { useProvidersQuery } from "../../../shared/api/query-client";
import { relativeTime } from "../../../shared/lib/relative-time";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../../shared/ui/dropdown-menu";
import { WorkerDetailsDialog } from "./WorkerDetailsDialog";
import { WorkerText } from "./WorkerReport";
import { shortTaskTitle } from "./model/task-title";
import { AgentIcon } from "../../../shared/ui/agent-icon";
import { Button } from "../../../shared/ui/button";
import { Hint } from "../../../shared/ui/Hint";
import { VirtualizedList } from "../../../shared/ui/virtualized-list";
import "./workers.css";
import { useBackgroundWork, type BackgroundWork } from "../model/background-work";
import { useSubagentPanelStore } from "../model/subagent-panel-store";
import { SubagentQuiet } from "../transcript/SubagentQuiet";

function workerDisplayState(w: Worker): {
  category: "running" | "needs-you" | "failed" | "done" | "idle";
  label: string;
} {
  if (w.pendingApprovals && w.pendingApprovals.length > 0) {
    return { category: "needs-you", label: msg("Waiting on you") };
  }
  switch (w.status) {
    case "starting":
      return { category: "running", label: msg("Starting") };
    case "running":
      if (w.threadStatus === "waiting_approval") {
        return { category: "needs-you", label: msg("Waiting on you") };
      }
      if (w.threadStatus === "running" || w.threadStatus === "starting") {
        return { category: "running", label: msg("Running") };
      }
      return { category: "idle", label: msg("Idle") };
    case "stopping":
      return { category: "running", label: msg("Stopping…") };
    case "succeeded":
      return { category: "done", label: msg("Completed") };
    case "failed":
      return { category: "failed", label: msg("Failed") };
    case "lost":
      return { category: "failed", label: msg("Stopped unexpectedly") };
    case "stopped":
      return { category: "failed", label: msg("Stopped") };
    case "abandoned":
      return { category: "failed", label: msg("Abandoned") };
    default:
      return { category: "idle", label: w.status || msg("Idle") };
  }
}

function queuedLabel(task: QueuedTask): string {
  if (task.status === "blocked") return msg("Waiting for a decision");
  if (task.status === "pending") return msg("Waiting for dependencies");
  return msg("Waiting for a worker");
}

function QueuedTaskRow({ task }: { task: QueuedTask }) {
  return (
    <li data-worker-queue-row={task.status} className="flex items-center gap-2 rounded-lg px-2 py-1.5">
      <span className="flex size-5 shrink-0 items-center justify-center text-chat-foreground-faint">
        <Clock3 className="size-3.5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="truncate font-medium text-chat-foreground-strong">{task.title}</span>
          {task.stage && (
            <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-3xs font-medium leading-none text-muted-foreground">
              {task.stage}
            </span>
          )}
        </span>
        <span className="block truncate text-2xs text-chat-foreground-faint">
          {msg("Queued")} · {queuedLabel(task)}
        </span>
      </span>
    </li>
  );
}

export function formatWorkerAction(action?: WorkerAction): string {
  const target = action?.target?.trim();
  if (!action || !target) return "";
  switch (action.kind) {
    case "file_change":
      return action.active
        ? msg("Editing {{v0}}", { v0: target })
        : msg("Edited {{v0}}", { v0: target });
    case "command":
    case "mcp_tool":
      return action.active
        ? msg("Running {{v0}}", { v0: target })
        : msg("Ran {{v0}}", { v0: target });
    case "read":
      return action.active
        ? msg("Reading {{v0}}", { v0: target })
        : msg("Read {{v0}}", { v0: target });
    case "search":
      return action.active
        ? msg("Searching {{v0}}", { v0: target })
        : msg("Searched {{v0}}", { v0: target });
    case "list_files":
      return action.active
        ? msg("Listing {{v0}}", { v0: target })
        : msg("Listed {{v0}}", { v0: target });
    case "web":
      return action.active
        ? msg("Searching web: {{v0}}", { v0: target })
        : msg("Searched web: {{v0}}", { v0: target });
    case "subagent":
      return msg("Subagent: {{v0}}", { v0: target });
    case "plan":
      return target;
    default:
      return target;
  }
}

export function formatWorkerTokens(tokens?: number): string {
  if (!tokens || !Number.isFinite(tokens) || tokens <= 0) return "";
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`;
  if (tokens >= 10_000) return `${Math.round(tokens / 1_000)}k`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}k`;
  return String(Math.round(tokens));
}

function WorkerDotWave() {
  return (
    <span className="worker-dock-wave" aria-hidden="true">
      {Array.from({ length: 9 }).map((_, i) => (
        <span key={i} className="worker-dock-dot" style={{ ["--dot-i" as string]: i }} />
      ))}
    </span>
  );
}

function BackgroundWorkRow({
  work,
  now,
  busy,
  onOpen,
  onStop,
}: {
  work: BackgroundWork;
  now: number;
  busy: boolean;
  onOpen: () => void;
  onStop: () => void;
}) {
  const age = work.startedAt ? relativeTime(work.startedAt, now) : "";
  const isAgent = work.kind === "subagent";
  const state = work.needsYou ? msg("Waiting on you") : isAgent ? msg("Running") : msg("Running in background");
  return (
    <li data-background-work-row={work.kind} className="group/brow flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-accent">
      <button
        type="button"
        className="flex min-w-0 flex-1 items-center gap-2 text-left"
        disabled={!isAgent}
        onClick={onOpen}
      >
        <span className="relative flex size-5 shrink-0 items-center justify-center text-chat-foreground-faint">
          {isAgent ? <Bot className="size-3.5" /> : <SquareTerminal className="size-3.5" />}
          <span className="worker-status-badge" data-worker-state={work.needsYou ? "needs-you" : "running"}>
            {work.needsYou ? <AlertCircle className="size-2.5" /> : <Loader2 className="size-2.5 animate-spin" />}
          </span>
        </span>
        <span className="min-w-0 flex-1">
          <span className={`block truncate font-medium text-chat-foreground-strong ${isAgent ? "" : "font-mono text-2xs"}`}>
            {work.title}
          </span>
          <span className="block truncate text-2xs text-chat-foreground-faint">
            {isAgent ? msg("Subagent") : msg("Command")} · {state}
            {work.detail ? <> · <span className="text-chat-foreground">{work.detail}</span></> : null}
          </span>
        </span>
      </button>
      <SubagentQuiet since={work.quietSince} />
      {age && <span className="shrink-0 tabular-nums text-2xs text-chat-foreground-faint group-hover/brow:hidden">{age}</span>}
      <div className="hidden shrink-0 items-center gap-1 group-hover/brow:flex group-focus-within/brow:flex">
        {work.taskId && (
          <Hint label={msg("Stop")}>
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={msg("Stop {{v0}}", { v0: work.title })}
              disabled={busy}
              onClick={onStop}
            >
              <Square className="size-3" />
            </Button>
          </Hint>
        )}
        {isAgent && (
          <Button size="xs" variant="ghost" onClick={onOpen}>{msg("Show")}</Button>
        )}
      </div>
    </li>
  );
}

export function Workers({
  team,
  threadStatus,
  threadId,
  open,
  onError,
}: {
  team?: Team;
  threadStatus?: string;
  threadId: string;
  open: (worker: Worker) => void;
  onError?: (msg: string) => void;
}) {
  const [scroll, setScroll] = useState<HTMLDivElement | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [detailsId, setDetailsId] = useState("");
  const [actionError, setActionError] = useState("");
  const [dismissedApprovals, setDismissedApprovals] = useState<Record<string, boolean>>({});
  const [selectedApproval, setSelectedApproval] = useState("");
  const [busyId, setBusyId] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const dockRef = useRef<HTMLDivElement>(null);
  const attachDock = useCallback((node: HTMLDivElement) => {
    dockRef.current = node;
    const stop = trackChatHeight(node);
    return () => {
      dockRef.current = null;
      stop?.();
    };
  }, []);
  const queryClient = useQueryClient();
  const query = useWorkers(threadId);
  const queueQuery = useQueuedTasks(threadId);
  const queue = team ? [] : queueQuery.data ?? [];
  const providers = useProvidersQuery(true).data ?? [];
  const agentName = (agent: string) => providers.find((provider) => provider.id === agent)?.name || agent;
  const background = useBackgroundWork(threadId);
  const openSubagent = useSubagentPanelStore((s) => s.openSubagent);
  const setVisibleTeamApproval = useTeamApprovalVisibilityStore((s) => s.setVisible);

  const allWorkers = useMemo(
    () => (query.data || []).filter((w) => w.coordinator === threadId),
    [query.data, threadId],
  );

  const workers = team ? [] : allWorkers;
  const stats = useMemo(() => {
    let running = 0;
    let needsYou = 0;
    let failed = 0;
    let done = 0;
    const pendingApprovals: Array<{ worker: Worker; approval: NonNullable<Worker["pendingApprovals"]>[number] }> = [];
    const seen = new Set<string>();
    for (const w of team ? latestTeamWork(allWorkers) : allWorkers) {
      const st = workerDisplayState(w);
      if (!team) {
        if (st.category === "running") running++;
        else if (st.category === "needs-you") needsYou++;
        else if (st.category === "failed") failed++;
        else if (st.category === "done") done++;
      }
      for (const a of w.pendingApprovals || []) {
        if (w.historical || w.superseded || a.status !== "pending" || seen.has(a.id)) continue;
        seen.add(a.id);
        pendingApprovals.push({ worker: w, approval: a });
      }
    }
    for (const work of background) {
      if (work.needsYou) needsYou++;
      else running++;
    }
    return { running, needsYou, failed, done, pendingApprovals };
  }, [allWorkers, team, background]);
  const details = allWorkers.find((worker) => worker.id === detailsId);
  const pending = stats.pendingApprovals.filter(({approval}) => !dismissedApprovals[approval.id]);
  const activeApproval = pending.find(({approval}) => approval.id === selectedApproval)
    ?? pending.find(({approval}) => approval.kind !== "question") ?? pending[0];
  const nextApproval = activeApproval && pending.length > 1
    ? pending[(pending.indexOf(activeApproval) + 1) % pending.length] : undefined;
  const deferred = stats.pendingApprovals.length - pending.length;
  useEffect(() => {
    if (activeApproval && dockRef.current) dockRef.current.scrollTop = 0;
  }, [activeApproval?.approval.id]);
  const needsChat = activeApproval && (activeApproval.approval.kind === "question" || activeApproval.approval.kind === "plan" || activeApproval.approval.personOnly);
  const approvalSummary = activeApproval?.approval.command &&
    activeApproval.approval.summary.startsWith("Run command:")
      ? msg("Run command")
      : activeApproval?.approval.summary;

  useEffect(() => {
    if (!workers.length && !background.length) return;
    const id = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(id);
  }, [workers.length, background.length]);

  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setExpanded(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expanded]);

  useEffect(() => {
    if (!team) return;
    setVisibleTeamApproval(threadId, activeApproval?.approval.id);
    return () => setVisibleTeamApproval(threadId);
  }, [team, threadId, activeApproval?.approval.id, setVisibleTeamApproval]);

  if (!team && !workers.length && !background.length && !queue.length) return null;

  const subagentCount = background.filter((w) => w.kind === "subagent").length;
  const commandCount = background.length - subagentCount;
  const workerRunning = workers.filter((w) => workerDisplayState(w).category === "running").length;
  const parts: string[] = [];
  if (stats.failed > 0) parts.push(msg("{{count}} failed", { count: stats.failed }));
  if (stats.needsYou > 0) parts.push(msg("{{count}} needs you", { count: stats.needsYou }));
  if (!parts.length) {
    if (workers.length || queue.length) {
      parts.push(msg("{{count}} workers running", { count: workerRunning, defaultValue_one: "{{count}} worker running" }));
    }
    if (stats.done > 0) parts.push(msg("{{count}} completed", { count: stats.done }));
    if (queue.length) parts.push(msg("{{count}} queued", { count: queue.length }));
    if (subagentCount) parts.push(msg("{{count}} subagents", { count: subagentCount, defaultValue_one: "{{count}} subagent" }));
    if (commandCount) parts.push(msg("{{count}} background commands", { count: commandCount, defaultValue_one: "{{count}} background command" }));
  }
  const summary = parts.join(" · ");
  const regionLabel = workers.length || queue.length
    ? subagentCount && commandCount
      ? msg("Workers, subagents, and background commands")
      : subagentCount
        ? msg("Workers and subagents")
        : commandCount
          ? msg("Workers and background commands")
          : msg("Orchestration workers")
    : subagentCount && commandCount
      ? msg("Subagents and background commands")
      : subagentCount
        ? msg("Subagents")
        : msg("Background commands");

  async function handleStop(dispatchId: string) {
    setBusyId(dispatchId);
    try {
      await stopWorker(dispatchId);
      await queryClient.invalidateQueries({ queryKey: ["orchestration"] });
    } catch (e) {
      onError?.(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId("");
    }
  }

  async function workerAction(worker: Worker, action: "release" | "keep-open") {
    setBusyId(worker.id);
    setActionError("");
    try {
      await api(`orchestration/worker-${action}`, { id: worker.id });
      await queryClient.invalidateQueries({ queryKey: ["orchestration"] });
    } catch (error) {
      setActionError((error as Error).message);
    } finally {
      setBusyId("");
    }
  }

  async function handleStopAll() {
    setBusyId("all");
    try {
      const active = workers.filter((w) => workerDisplayState(w).category === "running");
      await Promise.all([
        ...active.map((w) => stopWorker(w.id)),
        ...background.filter((w) => w.taskId).map((w) => stopBackgroundTask(threadId, w.id)),
      ]);
      await queryClient.invalidateQueries({ queryKey: ["orchestration"] });
    } catch (e) {
      onError?.(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId("");
    }
  }

  async function handleStopBackground(work: BackgroundWork) {
    setBusyId(work.id);
    setActionError("");
    try {
      await stopBackgroundTask(threadId, work.id);
    } catch (e) {
      setActionError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId("");
    }
  }

  async function handleClearFailed() {
    setBusyId("clear");
    try {
      await clearFailedWorkers(threadId);
      await queryClient.invalidateQueries({ queryKey: ["orchestration"] });
    } catch (e) {
      onError?.(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId("");
    }
  }

  async function handleWorkerApproval(approvalId: string, decision: string) {
    setBusyId(approvalId);
    try {
      await approveWorkerPrompt(approvalId, decision);
      await queryClient.invalidateQueries({ queryKey: ["orchestration"] });
    } catch (e) {
      onError?.(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId("");
    }
  }

  return (
    <div
      ref={attachDock}
      data-native-chat-background-tasks="true"
      data-team-dock={team ? "true" : undefined}
      className="native-chat-composer-gutter [--composer-atomic-width:calc(var(--spacing)*64)] flex flex-col items-center gap-1.5 pb-1"
    >
      {team && (
        <TeamWorkers
          key={threadId}
          team={team}
          threadId={threadId}
          threadStatus={threadStatus}
          workers={allWorkers}
          queue={queueQuery.data ?? []}
          ready={query.isSuccess && queueQuery.isSuccess}
          readError={query.error || queueQuery.error}
          open={open}
          details={(w) => setDetailsId(w.id)}
          busy={!!busyId}
          stop={handleStop}
          action={workerAction}
          describe={(w) => workerDisplayState(w).label}
          formatAction={formatWorkerAction}
        />
      )}
      {activeApproval && (
        <div
          key={activeApproval.approval.id}
          data-native-chat-worker-approvals="true"
          className="worker-request mx-auto w-full max-w-(--chat-content-max-width) rounded-xl border border-status-warning/35 bg-card p-2.5 text-xs shadow-sm"
        >
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1">
            <div className="flex min-w-0 flex-1 items-center gap-1.5 font-medium text-chat-foreground-strong">
              <Shield className="size-3.5 shrink-0 text-status-warning-text" />
              <span className="truncate">{msg("Worker · {{title}} · Waiting on you", { title: shortTaskTitle(activeApproval.worker.title) })}</span>
            </div>
            {nextApproval && (
              <Button size="xs" variant="outline" aria-label={msg("Next request")}
                onClick={() => setSelectedApproval(nextApproval.approval.id)}>
                {pending.indexOf(activeApproval) + 1}/{pending.length} <ChevronDown className="size-3" />
              </Button>
            )}
          </div>
          <div className="worker-request-body">
            {activeApproval.approval.kind === "question" || activeApproval.approval.kind === "plan" ? (
              <WorkerText worker={activeApproval.worker} text={approvalSummary || ""} className="text-chat-foreground" />
            ) : (
              <div className="whitespace-pre-wrap break-words text-chat-foreground">{approvalSummary}</div>
            )}
            {!!(activeApproval.approval.command || activeApproval.approval.paths?.length) && (
              <pre className="mt-1 whitespace-pre-wrap break-words rounded-md bg-chat-code-surface p-1.5 font-mono text-2xs">
                {activeApproval.approval.command || activeApproval.approval.paths?.join("\n")}
              </pre>
            )}
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-1">
            {!needsChat && (
              <>
                <Button size="xs" disabled={!!busyId} onClick={() => void handleWorkerApproval(activeApproval.approval.id, "allow")}>
                  {msg("Allow")}
                </Button>
                <Button size="xs" variant="outline" disabled={!!busyId} onClick={() => void handleWorkerApproval(activeApproval.approval.id, "deny")}>
                  {msg("Deny")}
                </Button>
                {(activeApproval.approval.options || []).includes("always") && (
                  <Button size="xs" variant="outline" disabled={!!busyId} onClick={() => void handleWorkerApproval(activeApproval.approval.id, "always")}>
                    {msg("Always allow")}
                  </Button>
                )}
              </>
            )}
            <Button size="xs" variant={needsChat ? "default" : "ghost"} onClick={() => open(activeApproval.worker)}>
              <ExternalLink className="size-3" />{msg("Open worker")}
            </Button>
            <Button size="xs" variant="ghost" onClick={() =>
              setDismissedApprovals((prev) => ({ ...prev, [activeApproval.approval.id]: true }))
            }>{msg("Not now")}</Button>
          </div>
        </div>
      )}
      {deferred > 0 && (
        <Button size="xs" variant="ghost" onClick={() => setDismissedApprovals({})}>
          {msg("Show deferred requests ({{count}})", {count: deferred})}
        </Button>
      )}

      {expanded && (
        <div
          data-worker-dock-panel="true"
          role="region"
          aria-label={regionLabel}
          className="worker-dock-panel mx-auto w-full max-w-[36.25rem] rounded-xl border border-floating-border bg-floating-surface p-2 text-xs shadow-floating"
        >
          <div className="mb-1.5 flex items-center justify-between gap-2 px-1">
            <span className="font-medium text-chat-foreground-strong">
              {regionLabel} ({workers.length + background.length + queue.length})
            </span>
            <div className="flex items-center gap-1" data-worker-dock-actions="true">
              <Button size="icon-xs" variant="ghost" aria-label={msg("Orchestration settings")} onClick={() => openSettingsScreen("orchestration")}><Settings2 /></Button>
              {stats.failed > 0 && (
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={busyId === "clear"}
                  onClick={() => void handleClearFailed()}
                >
                  <Trash2 className="size-3" />{msg("Clear failed")}</Button>
              )}
              {stats.running > 0 && (
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={busyId === "all"}
                  onClick={() => void handleStopAll()}
                >
                  <Square className="size-3" />{msg("Stop all")}</Button>
              )}
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={msg("Close workers panel")}
                onClick={() => setExpanded(false)}
              >
                <X className="size-3.5" />
              </Button>
            </div>
          </div>
          {background.length > 0 && (
            <ul data-background-work-list="true" className="flex flex-col">
              {background.map((work) => (
                <BackgroundWorkRow
                  key={work.id}
                  work={work}
                  now={now}
                  busy={busyId === work.id}
                  onOpen={() => {
                    if (work.kind === "subagent") {
                      openSubagent(threadId, work.id);
                      setExpanded(false);
                    }
                  }}
                  onStop={() => void handleStopBackground(work)}
                />
              ))}
            </ul>
          )}
          {queue.length > 0 && (
            <ul data-worker-queue-list="true" className="flex flex-col">
              {queue.map((task) => <QueuedTaskRow key={task.id} task={task} />)}
            </ul>
          )}
          {workers.length > 0 && (
          <div ref={setScroll} className="orch-worker-list">
            <VirtualizedList<Worker>
              scrollElement={scroll}
              rows={workers}
              getRowKey={(w) => w.id}
              estimateRowHeightPx={42}
              renderRow={(w) => {
                const st = workerDisplayState(w);
                const actionText = formatWorkerAction(w.currentAction);
                const tokensText = formatWorkerTokens(w.totalTokens);
                const ageText = w.updatedAt ? relativeTime(w.updatedAt, now) : "";
                return (
                  <div
                    key={w.id}
                    data-worker-dock-row="true"
                    className="group/wrow flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-accent"
                  >
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      disabled={!w.threadId}
                      onClick={() => open(w)}
                    >
                      <span className="relative flex size-5 shrink-0 items-center justify-center">
                        <AgentIcon agent={w.agent} />
                        <span className="worker-status-badge" data-worker-state={st.category}>
                          {st.category === "running" ? (
                            <Loader2 className="size-2.5 animate-spin" />
                          ) : st.category === "needs-you" ? (
                            <AlertCircle className="size-2.5" />
                          ) : st.category === "failed" ? (
                            <X className="size-2.5" />
                          ) : st.category === "done" ? (
                            <Check className="size-2.5" />
                          ) : (
                            <Circle className="size-2" />
                          )}
                        </span>
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate font-medium text-chat-foreground-strong">
                            {w.title}
                          </span>
                          {w.stage && (
                            <span
                              data-worker-stage={w.stage}
                              className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-3xs font-medium leading-none text-muted-foreground"
                            >
                              {w.stage}
                            </span>
                          )}
                        </span>
                        <span className="block truncate text-2xs text-chat-foreground-faint">
                          {agentName(w.agent)} · {st.label}
                          {actionText ? (
                            <>
                              {" · "}
                              <span data-worker-action="true" className="text-chat-foreground">
                                {actionText}
                              </span>
                            </>
                          ) : null}
                          {w.keepOpen ? msg(" · Kept open") : ""}
                        </span>
                      </span>
                    </button>
                    <span className="flex shrink-0 items-center gap-1.5 tabular-nums text-2xs text-chat-foreground-faint group-hover/wrow:hidden">
                      {tokensText && <span data-worker-tokens="true">{tokensText}</span>}
                      {ageText && <span>{ageText}</span>}
                    </span>
                    <div className="hidden shrink-0 items-center gap-1 group-hover/wrow:flex group-focus-within/wrow:flex">
                      {st.category === "running" && (
                        <Hint label={msg("Stop worker")}>
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            aria-label={msg("Stop {{v0}}", { v0: w.title })}
                            disabled={busyId === w.id}
                            onClick={() => void handleStop(w.id)}
                          >
                            <Square className="size-3" />
                          </Button>
                        </Hint>
                      )}
                      {w.threadId && (
                        <Button size="xs" variant="ghost" onClick={() => open(w)}>{msg("Open")}</Button>
                      )}
                    </div>
                    <DropdownMenu modal={false}>
                      <DropdownMenuTrigger asChild>
                        <Button size="icon-xs" variant="ghost" aria-label={msg("Actions for {{v0}}", { v0: w.title })} disabled={!!busyId}><MoreHorizontal /></Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => setDetailsId(w.id)}>{msg("Worker details…")}</DropdownMenuItem>
                        {w.threadId && !w.keepOpen && !w.releasedAt && (
                          <DropdownMenuItem onSelect={() => void workerAction(w, "keep-open")}>{msg("Keep open")}</DropdownMenuItem>
                        )}
                        {w.threadId && !w.releasedAt && ["succeeded", "failed", "stopped", "abandoned"].includes(w.status) && (
                          <DropdownMenuItem onSelect={() => void workerAction(w, "release")}>{msg("Close worker chat")}</DropdownMenuItem>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                );
              }}
            />
          </div>
          )}
        </div>
      )}

      {actionError && <p role="alert" className="text-xs text-destructive">{actionError}</p>}
      {details && (
        <WorkerDetailsDialog
          key={details.id}
          worker={details}
          agent={agentName(details.agent)}
          status={workerDisplayState(details).label}
          action={formatWorkerAction(details.currentAction)}
          tokens={formatWorkerTokens(details.totalTokens)}
          close={() => setDetailsId("")}
          open={() => {
            setDetailsId("");
            open(details);
          }}
        />
      )}
      {(!team || background.length>0) && <button
        type="button"
        data-worker-dock-chip="true"
        aria-label={regionLabel}
        data-worker-dock-state={
          stats.failed > 0
            ? "failed"
            : stats.needsYou > 0
              ? "needs-you"
              : stats.running > 0
                ? "running"
                : queue.length > 0
                  ? "queued"
                  : "done"
        }
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
        className="worker-dock-chip flex h-6 items-center gap-1.5 rounded-full border border-border bg-card/95 px-2.5 text-xs font-medium text-chat-foreground shadow-sm backdrop-blur-md hover:bg-accent"
      >
        {stats.running > 0 ? (
          <WorkerDotWave />
        ) : stats.needsYou > 0 ? (
          <AlertCircle className="size-3.5 text-status-warning-text" />
        ) : stats.failed > 0 ? (
          <span className="size-2 rounded-full bg-destructive" />
        ) : queue.length > 0 ? (
          <Clock3 className="size-3.5 text-muted-foreground" />
        ) : (
          <span className="size-2 rounded-full bg-status-success" />
        )}
        <span>{summary}</span>
        {expanded ? (
          <ChevronDown className="size-3 text-muted-foreground" />
        ) : (
          <ChevronUp className="size-3 text-muted-foreground" />
        )}
      </button>}
    </div>
  );
}
