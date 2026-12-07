import { msg } from "../../../shared/i18n/use-translate";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronUp,
  Circle,
  ExternalLink,
  Loader2,
  MoreHorizontal,
  Settings2,
  Shield,
  Square,
  Trash2,
  X,
} from "lucide-react";
import {
  approveWorkerPrompt,
  clearFailedWorkers,
  stopWorker,
  useWorkers,
  type Worker,
  type WorkerAction,
} from "../../../shared/api/orchestration";
import { openSettingsScreen } from "../../../entities/workspace/model/workspace-actions";
import { api } from "../../../shared/api/client";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../../shared/ui/dropdown-menu";
import { WorkerDetailsDialog } from "./WorkerDetailsDialog";
import { AgentIcon } from "../../../shared/ui/agent-icon";
import { Button } from "../../../shared/ui/button";
import { Hint } from "../../../shared/ui/Hint";
import { VirtualizedList } from "../../../shared/ui/virtualized-list";
import "./workers.css";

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

function relativeTime(iso?: string, nowMs = Date.now()): string {
  if (!iso) return "";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const sec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (sec < 60) return msg("{{v0}}s", { v0: sec });
  const min = Math.floor(sec / 60);
  if (min < 60) return msg("{{v0}}m", { v0: min });
  const hr = Math.floor(min / 60);
  return msg("{{v0}}h", { v0: hr });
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

export function Workers({
  threadId,
  open,
  onError,
}: {
  threadId: string;
  open: (worker: Worker) => void;
  onError?: (msg: string) => void;
}) {
  const [scroll, setScroll] = useState<HTMLDivElement | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [detailsId, setDetailsId] = useState("");
  const [actionError, setActionError] = useState("");
  const [dismissedApprovals, setDismissedApprovals] = useState<Record<string, boolean>>({});
  const [busyId, setBusyId] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const dockRef = useRef<HTMLDivElement>(null);
  const queryClient = useQueryClient();
  const query = useWorkers();

  const workers = useMemo(
    () => (query.data || []).filter((w) => w.coordinator === threadId),
    [query.data, threadId],
  );

  const stats = useMemo(() => {
    let running = 0;
    let needsYou = 0;
    let failed = 0;
    let done = 0;
    const pendingApprovals: Array<{ worker: Worker; approval: NonNullable<Worker["pendingApprovals"]>[number] }> = [];
    for (const w of workers) {
      const st = workerDisplayState(w);
      if (st.category === "running") running++;
      else if (st.category === "needs-you") needsYou++;
      else if (st.category === "failed") failed++;
      else if (st.category === "done") done++;
      for (const a of w.pendingApprovals || []) {
        if (!dismissedApprovals[a.id]) {
          pendingApprovals.push({ worker: w, approval: a });
        }
      }
    }
    return { running, needsYou, failed, done, pendingApprovals };
  }, [workers, dismissedApprovals]);

  useEffect(() => {
    if (!workers.length) return;
    const id = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(id);
  }, [workers.length]);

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

  if (!workers.length) return null;

  const summary =
    stats.failed > 0
      ? msg("{{count}} failed", { count: stats.failed })
      : stats.needsYou > 0
        ? msg("{{count}} needs you", { count: stats.needsYou })
        : stats.running > 0
          ? msg("{{count}} workers running", { count: stats.running, defaultValue_one: "{{count}} worker running" })
          : msg("{{count}} workers", { count: workers.length, defaultValue_one: "{{count}} worker" });

  const details = workers.find((worker) => worker.id === detailsId);
  const activeApproval = stats.pendingApprovals[0] || null;
  const extraApprovals = Math.max(0, stats.pendingApprovals.length - 1);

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
      await Promise.all(active.map((w) => stopWorker(w.id)));
      await queryClient.invalidateQueries({ queryKey: ["orchestration"] });
    } catch (e) {
      onError?.(e instanceof Error ? e.message : String(e));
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
      ref={dockRef}
      data-native-chat-background-tasks="true"
      className="native-chat-composer-gutter flex flex-col items-center gap-1.5 pb-1"
    >
      {activeApproval && (
        <div
          data-native-chat-worker-approvals="true"
          className="mx-auto w-full max-w-(--chat-content-max-width) rounded-xl border border-amber-500/35 bg-card p-2.5 text-xs shadow-sm"
        >
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5 font-medium text-chat-foreground-strong">
              <Shield className="size-3.5 shrink-0 text-amber-500" />
              <span className="truncate">{msg("Worker · ")}{activeApproval.worker.title}{msg(" · Waiting on you")}</span>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Button
                size="xs"
                variant="ghost"
                onClick={() => open(activeApproval.worker)}
              >
                <ExternalLink className="size-3" />{msg("Open worker")}</Button>
              <Button
                size="xs"
                variant="ghost"
                onClick={() =>
                  setDismissedApprovals((prev) => ({ ...prev, [activeApproval.approval.id]: true }))
                }
              >
                {msg("Not now")}
              </Button>
            </div>
          </div>
          <div className="mb-1.5 text-chat-foreground">{activeApproval.approval.summary}</div>
          {(activeApproval.approval.command || activeApproval.approval.paths?.length) && (
            <pre className="mb-2 max-h-24 overflow-auto whitespace-pre-wrap break-words rounded-md bg-chat-code-surface p-1.5 font-mono text-[11px]">
              {activeApproval.approval.command || activeApproval.approval.paths?.join("\n")}
            </pre>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              <Button
                size="xs"
                disabled={busyId === activeApproval.approval.id}
                onClick={() => void handleWorkerApproval(activeApproval.approval.id, "allow")}
              >
                {msg("Allow")}
              </Button>
              {(activeApproval.approval.options || []).includes("always") && (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={busyId === activeApproval.approval.id}
                  onClick={() => void handleWorkerApproval(activeApproval.approval.id, "always")}
                >
                  {msg("Always allow")}
                </Button>
              )}
              <Button
                size="xs"
                variant="ghost"
                disabled={busyId === activeApproval.approval.id}
                onClick={() => void handleWorkerApproval(activeApproval.approval.id, "deny")}
              >
                {msg("Deny")}
              </Button>
            </div>
            {extraApprovals > 0 && (
              <span className="text-[11px] text-chat-foreground-faint">
                +{extraApprovals}{msg(" more waiting on you")}</span>
            )}
          </div>
        </div>
      )}

      {expanded && (
        <div
          data-worker-dock-panel="true"
          role="region"
          aria-label={msg("Orchestration workers")}
          className="worker-dock-panel mx-auto w-full max-w-[36.25rem] rounded-xl border border-floating-border bg-floating-surface p-2 text-xs shadow-floating"
        >
          <div className="mb-1.5 flex items-center justify-between gap-2 px-1">
            <span className="font-medium text-chat-foreground-strong">{msg("Workers (")}{workers.length})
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
                const ageText = relativeTime(w.updatedAt, now);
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
                              className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium leading-none text-muted-foreground"
                            >
                              {w.stage}
                            </span>
                          )}
                        </span>
                        <span className="block truncate text-[11px] text-chat-foreground-faint">
                          {w.agent} · {st.label}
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
                    <span className="flex shrink-0 items-center gap-1.5 tabular-nums text-[11px] text-chat-foreground-faint group-hover/wrow:hidden">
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
                    <DropdownMenu>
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
        </div>
      )}

      {actionError && <p role="alert" className="text-xs text-destructive">{actionError}</p>}
      {details && (
        <WorkerDetailsDialog
          key={details.id}
          worker={details}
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
      <button
        type="button"
        data-worker-dock-chip="true"
        aria-label={msg("Orchestration workers")}
        data-worker-dock-state={
          stats.failed > 0
            ? "failed"
            : stats.needsYou > 0
              ? "needs-you"
              : stats.running > 0
                ? "running"
                : "done"
        }
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
        className="worker-dock-chip flex h-6 items-center gap-1.5 rounded-full border border-border bg-card/95 px-2.5 text-xs font-medium text-chat-foreground shadow-sm backdrop-blur-md hover:bg-accent"
      >
        {stats.running > 0 ? (
          <WorkerDotWave />
        ) : stats.needsYou > 0 ? (
          <AlertCircle className="size-3.5 text-amber-500" />
        ) : stats.failed > 0 ? (
          <span className="size-2 rounded-full bg-destructive" />
        ) : (
          <span className="size-2 rounded-full bg-status-success" />
        )}
        <span>{summary}</span>
        {expanded ? (
          <ChevronDown className="size-3 text-muted-foreground" />
        ) : (
          <ChevronUp className="size-3 text-muted-foreground" />
        )}
      </button>
    </div>
  );
}
