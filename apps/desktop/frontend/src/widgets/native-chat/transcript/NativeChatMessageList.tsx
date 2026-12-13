import { useLanguage } from "../../../shared/i18n/language";
import { msg } from "../../../shared/i18n/use-translate";
import { providerDisplayName } from "../../../entities/provider/model/types";
import { WorkspaceDialog } from "../../../shared/ui/ActionDialog";
import { memo, useEffect, useMemo, useState } from "react";
import type {
  Approval,
  Attachment,
  Checkpoint,
  ErrorPayload,
  FileChangePayload,
  HandoffPayload,
  Item,
  MessagePayload,
  PlanPayload,
  ReasoningPayload,
  StatusPayload,
  Thread,
  Turn,
} from "../../../entities/session/model/types";
import { Icon } from "../../../shared/ui/Icon";
import { Hint } from "../../../shared/ui/Hint";
import { NativeChatCardFrame } from "./NativeChatCardFrame";
import { NativeChatUserBubble } from "./NativeChatUserBubble";
import { NativeChatDividerRow } from "./NativeChatDividerRow";
import { NativeChatTurnStatus } from "./NativeChatTurnStatus";
import { NativeChatTurnActivityLine } from "./NativeChatTurnActivityLine";
import { NativeChatNoticeRow } from "./NativeChatNoticeRow";
import { NativeChatAgentMailRow } from "./NativeChatAgentMailRow";
import { NativeChatToolRun } from "./NativeChatToolRun";
import { NativeChatReasoningRow, StreamText } from "./NativeChatReasoningRow";
import { groupWorkRuns, type ToolRunAsides } from "./lib/work-runs";
import {
  failureNotice,
  parseAgentMail,
  retryNoticeText,
  turnStatusLabel,
  turnVerdict,
  workedSeconds,
} from "./lib/agent-cycle";
import {
  itemToToolEntries,
  toolLiveActivityText,
  type ToolEntry,
} from "./lib/tool-run-model";
import {
  Check,
  Copy,
  FileImage,
  FileVideo,
  GitFork,
  Pencil,
  Play,
  ShieldCheck,
  Undo2,
} from "lucide-react";
import { Button } from "../../../shared/ui/WorkspaceControls";
import { Button as ActionButton } from "../../../shared/ui/button";
import { useWorkerIndex } from "../../../shared/api/orchestration";
import { AnimatedHeight } from "../../../shared/ui/AnimatedHeight";
import { MarkdownContent } from "./MarkdownContent";
import { NativeChatDiffLines } from "./NativeChatDiffCard";
import { NativeChatTranscriptViewport, retainedFolds } from "./NativeChatTranscriptViewport";
import { NativeChatLoadingCue } from "./NativeChatLoadingCue";
import { openTurnChanges, NativeChatTurnRow } from "./NativeChatTurnRow";
import { useThreadsStore } from "../../../entities/session/model/threads-store";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import { useShallow } from "zustand/react/shallow";
import {
  formatDurationMs,
  formatMessageTimestamp,
} from "./lib/activity-summary";
import { isTurnActivityLive } from "./lib/tool-activity";
import "./transcript.css";
import { NativeChatEmptyState } from "./NativeChatEmptyState";
import { NativeChatSubagentRow } from "./NativeChatSubagentRow";
import { NativeChatSubagentPanel } from "./NativeChatSubagentPanel";
import { useSubagentPanelStore } from "../model/subagent-panel-store";
import { subagentView, type SubagentView } from "./lib/subagent-view";

function copyText(text: string) {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
  }
  fallbackCopy(text);
  return Promise.resolve();
}

function fallbackCopy(text: string) {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand("copy");
  } finally {
    document.body.removeChild(ta);
  }
}

function CopyButton({
  text,
  timestamp,
}: {
  text: string | (() => string);
  timestamp?: string;
}) {
  const [copied, setCopied] = useState(false);
  const label = copied ? msg("Copied") : msg("Copy");
  return (
    <Hint label={timestamp ? label + " · " + timestamp : label}>
    <button
      type="button"
      aria-label={label}
      className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
      onClick={() => {
        void copyText(typeof text === "string" ? text : text()).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1500);
        });
      }}
    >
      {copied ? <Check className="size-3.5 text-status-success" /> : <Copy className="size-3.5" />}
    </button>
    </Hint>
  );
}

function InlineDiffBlock({ diff }: { diff: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="native-chat-inline-diff relative overflow-hidden rounded-lg border border-border bg-card font-mono text-xs leading-[1.7]">
      <button
        type="button"
        aria-label={copied ? msg("Diff copied") : msg("Copy diff")}
        onClick={() => {
          void copyText(diff).then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1500);
          });
        }}
        className="absolute right-1.5 top-1.5 z-10 flex items-center gap-1 rounded bg-card/90 px-1.5 py-0.5 font-sans text-3xs text-[var(--tertiary-foreground)] hover:text-foreground"
      >
        {copied ? <Check className="size-3 text-status-success" /> : <Copy className="size-3" />}
        {copied ? msg("Copied") : msg("Copy diff")}
      </button>
      <div className="max-h-64 overflow-auto py-0.5 scrollbar-sleek">
        <NativeChatDiffLines diff={diff} />
      </div>
    </div>
  );
}

type TimelineBlock =
  | { kind: "status"; id: string; text: string; statusKind?: string; detail?: string }
  | { kind: "subagent"; id: string; data: SubagentView }
  | { kind: "history"; id: string; text: string }
  | { kind: "approval"; approval: Approval }
  | { kind: "turn"; id: string }
  | { kind: "user"; id: string; text: string; attachments?: Attachment[]; createdAt?: string }
  | { kind: "assistant"; id: string; createdAt?: string; durationLabel?: string }
  | { kind: "thinking"; id: string; summary?: string; durationMs?: number; streaming?: boolean; hasText: boolean }
  | { kind: "tools"; items: ToolEntry[]; asides?: ToolRunAsides }
  | { kind: "plan"; id: string; title: string; filePath?: string; steps: Array<{ text: string; status: string }> }
  | { kind: "handoff"; id: string; from: string; to: string; summary: string }
  | {
      kind: "error";
      id: string;
      text: string;
      turnId: string;
      code?: string;
      failureKind?: string;
      resetAt?: string;
      details?: string;
    };

type TimelineEntry = TimelineBlock & {
  historyAction?: boolean;
  turn?: Turn;
  after?: Checkpoint;
  activityGroupId?: string;
  resolved?: boolean;
  latestTurn?: boolean;
};
type TurnStatusEntry = {
  kind: "turn-status";
  id: string;
  turn: Turn;
  foldId?: string;
};
type RenderEntry = TimelineEntry | TurnStatusEntry;

const FOLDED_KINDS = new Set(["thinking", "tools", "assistant", "status"]);

function buildBlocks(items: Item[], approvals: Approval[]): TimelineBlock[] {
  const blocks: TimelineBlock[] = [];
  const remaining = new Set(approvals.filter((a) => a.status !== "pending" && a.decision));
  for (const it of items) {
    for (const approval of remaining) {
      if (approval.itemId === it.id) {
        blocks.push({ kind: "approval", approval });
        remaining.delete(approval);
      }
    }
    if (it.preview && it.kind !== "user_message" && it.kind !== "assistant_message") {
      blocks.push({ kind: "history", id: it.id, text: it.kind.replaceAll("_", " ") });
      continue;
    }
    if (it.kind === "user_message") {
      const msg = (it.payload || {}) as MessagePayload;
      blocks.push({
        kind: "user",
        id: it.id,
        text: msg.text || "",
        attachments: msg.attachments,
        createdAt: it.createdAt,
      });
    } else if (it.kind === "assistant_message") {
      blocks.push({ kind: "assistant", id: it.id, createdAt: it.createdAt });
    } else if (it.kind === "reasoning") {
      const r = (it.payload || {}) as ReasoningPayload;
      blocks.push({
        kind: "thinking",
        id: it.id,
        summary: r.summary,
        durationMs: r.durationMs,
        streaming: it.status === "in_progress",
        hasText: Boolean((r.text || r.summary || "").trim()),
      });
    } else if (it.kind === "status") {
      const st = (it.payload || {}) as StatusPayload;
      blocks.push({
        kind: "status",
        id: it.id,
        statusKind: st.kind,
        text: st.label || st.kind || "Status",
        detail: st.detail,
      });
    } else if (it.kind === "error") {
      const err = (it.payload || {}) as ErrorPayload;
      blocks.push({
        kind: "error",
        id: it.id,
        turnId: it.turnId,
        text: err.message || "",
        code: err.code,
        failureKind: err.failureKind,
        resetAt: err.resetAt,
        details: err.details,
      });
    } else if (it.kind === "subagent") {
      blocks.push({ kind: "subagent", id: it.id, data: subagentView(it) });
    } else if (it.kind === "plan") {
      const plan = (it.payload || {}) as PlanPayload;
      blocks.push({
        kind: "plan",
        id: it.id,
        title: plan.title || msg("Plan"),
        filePath: plan.filePath,
        steps: plan.steps || [],
      });
    } else if (it.kind === "handoff") {
      const h = (it.payload || {}) as HandoffPayload;
      blocks.push({
        kind: "handoff",
        id: it.id,
        from: h.fromProvider ? providerDisplayName(h.fromProvider) : "previous provider",
        to: h.toProvider ? providerDisplayName(h.toProvider) : "new provider",
        summary: h.summary || "",
      });
    } else if (it.kind === "checkpoint" || it.kind === "approval") {
      continue;
    } else {
      const toolEntries = itemToToolEntries(it);
      if (toolEntries.length) {
        const prev = blocks[blocks.length - 1];
        if (prev && prev.kind === "tools") {
          prev.items.push(...toolEntries);
        } else {
          blocks.push({ kind: "tools", items: toolEntries });
        }
      }
    }
  }
  for (const approval of remaining) blocks.push({ kind: "approval", approval });
  return groupWorkRuns(blocks);
}


type NativeChatMessageListProps = {
  thread: Thread | null;
  readOnly?: boolean;
  approvals?: Approval[];
  checkpoints: Checkpoint[];
  historyActions: boolean;
  onHistory: (turn: string, fork: boolean, text?: string) => Promise<void>;
  onEditPrompt: (text: string) => void;
  turns: Turn[];
  running: boolean;
  loading: boolean;
  loadError?: string;
  onRetryLoad?: () => void;
  onOpenFile: (path: string) => void;
  onContinue?: () => void;
  onSetup?: (action: "sign-in" | "install") => void;
  agent?: string;
  stopping?: boolean;
};

export const NativeChatMessageList = memo(function NativeChatMessageList({
  thread,
  readOnly = false,
  approvals = [],
  checkpoints,
  turns,
  running,
  loading,
  loadError,
  onRetryLoad,
  historyActions,
  onHistory,
  onEditPrompt,
  onOpenFile,
  onContinue,
  onSetup,
  agent = "the agent",
  stopping = false,
}: NativeChatMessageListProps) {
  const language = useLanguage();
  const turnDiffSummaryHidden = useWorkspaceStore((s) => s.turnDiffSummaryHidden);
  const { data: workers = [] } = useWorkerIndex();
  const structure = useThreadsStore(
    useShallow((s) =>
      (s.itemIdsByThread[thread?.id || ""] || []).map((id) => {
        const item = s.itemsById[id];
        if (item.kind === "assistant_message" && !(item.payload as MessagePayload)?.text?.trim()) return null;
        return !item.preview &&
          item.status === "in_progress" &&
          (item.kind === "assistant_message" ||
            item.kind === "reasoning" ||
            item.kind === "command" ||
            item.kind === "subagent")
          ? id
          : item;
      }),
    ),
  );
  const items = useMemo(
    () => structure.filter((it) => it !== null).map((it) => (typeof it === "string" ? useThreadsStore.getState().itemsById[it] : it)),
    [structure],
  );
  const openSubagentId = useSubagentPanelStore((s) => (thread?.id ? s.openByThread[thread.id] : undefined));
  const [rewind, setRewind] = useState<{ turn: string; text: string } | null>(null);
  const [pending, setPending] = useState(false);
  const [searching, setSearching] = useState(false);
  const [folds, setFolds] = useState(() => retainedFolds(thread?.id));
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(id);
  }, []);

  const { afterByTurn, beforeCommits } = useMemo(() => {
    const afterByTurn = new Map<string, Checkpoint>();
    const beforeCommits = new Set<string>();
    for (const checkpoint of checkpoints) {
      if (checkpoint.phase === "before" && checkpoint.commit) beforeCommits.add(checkpoint.turnId);
      if (checkpoint.phase === "after" && !afterByTurn.has(checkpoint.turnId))
        afterByTurn.set(checkpoint.turnId, checkpoint);
    }
    return { afterByTurn, beforeCommits };
  }, [checkpoints]);

  const blocks = useMemo<RenderEntry[]>(() => {
    const ordered: RenderEntry[] = [];
    const byTurn = new Map<string, Item[]>();
    for (const item of items) {
      const group = byTurn.get(item.turnId) || [];
      group.push(item);
      byTurn.set(item.turnId, group);
    }
    const liveTurns = turns.filter((turn) => turn.status !== "reverted");
    const lastCompleted = liveTurns.reduce((n, turn, index) => (turn.status === "completed" ? index : n), -1);
    for (const [i, turn] of liveTurns.entries()) {
      const turnItems = byTurn.get(turn.id) || [];
      const after = afterByTurn.get(turn.id);
      const firstPrompt = turnItems.find((it) => it.kind === "user_message")?.id;
      const lastResponse = turnItems
        .slice()
        .reverse()
        .find((it) => it.kind === "assistant_message")?.id;
      const hasInProgressItem = turnItems.some((item) => item.status === "in_progress");
      const latestTurn = i === liveTurns.length - 1;
      const liveActivity = isTurnActivityLive(turn.status, running, latestTurn, hasInProgressItem);
      const turnBlocks: TimelineEntry[] = buildBlocks(
        turnItems,
        approvals.filter((a) => a.turnId === turn.id),
      )
        .filter((block) => !(liveActivity && latestTurn && block.kind === "thinking" && block.streaming))
        .filter(
          (block) =>
            block.kind !== "error" ||
            !failureNotice({ agent, code: block.code, failureKind: block.failureKind }).hidden,
        )
        .map((block) => ({
          ...block,
          turn,
          after,
          latestTurn,
          resolved: block.kind === "error" && i < lastCompleted,
          historyAction: "id" in block && (block.id === firstPrompt || block.id === lastResponse),
        }));
      let answer = -1;
      for (let b = turnBlocks.length - 1; b >= 0; b--) {
        if (turnBlocks[b].kind === "assistant" || turnBlocks[b].kind === "error") {
          answer = b;
          break;
        }
      }
      const folding = !liveActivity && turnBlocks.some((block, b) => b !== answer && FOLDED_KINDS.has(block.kind));
      const foldId = folding ? `turn-fold-${turn.id}` : undefined;
      const showStatus = !liveActivity && (folding || turnVerdict(turn.status) !== "success");
      const response = turnBlocks[answer];
      if (!liveActivity && !showStatus && response?.kind === "assistant") {
        const worked = workedSeconds(turn.startedAt, turn.endedAt);
        if (worked != null) response.durationLabel = turnStatusLabel(worked);
      }
      const statusEntry: TurnStatusEntry = {
        kind: "turn-status",
        id: "turn-status-" + turn.id,
        turn,
        foldId,
      };
      const promptIndex = turnBlocks.findIndex((block) => block.kind === "user");
      if (showStatus && promptIndex < 0) ordered.push(statusEntry);
      for (const [b, block] of turnBlocks.entries()) {
        ordered.push(foldId && b !== answer && FOLDED_KINDS.has(block.kind) ? { ...block, activityGroupId: foldId } : block);
        if (showStatus && b === promptIndex) ordered.push(statusEntry);
      }
      byTurn.delete(turn.id);
      if (
        !turnDiffSummaryHidden &&
        after?.files?.length &&
        turn.endedAt &&
        turn.status !== "running" &&
        turn.status !== "in_progress"
      ) {
        ordered.push({
          kind: "turn",
          id: "turn-" + turn.id,
          turn,
          after,
        });
      }
    }
    for (const turn of turns) {
      if (turn.status === "reverted") byTurn.delete(turn.id);
    }
    for (const [id, group] of byTurn) {
      ordered.push(
        ...buildBlocks(
          group,
          approvals.filter((a) => a.turnId === id),
        ),
      );
    }
    return ordered;
  }, [language, items, approvals, afterByTurn, turns, running, agent, turnDiffSummaryHidden]);

  const pendingApprovals = useMemo(
    () => approvals.filter((a) => a.status === "pending"),
    [approvals],
  );

  const liveStatusInfo = useMemo(() => {
    const activeTurn = turns.at(-1);
    const turnItems = activeTurn ? items.filter((it) => it.turnId === activeTurn.id) : [];
    const inProgress = [...turnItems].reverse().find((it) => it.status === "in_progress");
    let liveLabel = "";
    let reasoningId: string | undefined;
    if (inProgress) {
      if (inProgress.kind === "reasoning") reasoningId = inProgress.id;
      else if (inProgress.kind !== "assistant_message") {
        const tools = itemToToolEntries(inProgress);
        if (tools[0]) liveLabel = toolLiveActivityText(tools[0]);
      }
    }
    return { liveLabel, reasoningId };
  }, [language, turns, items]);
  const [reasoningOpen, setReasoningOpen] = useState(false);

  const workerByThread = useMemo(() => new Map(workers.map((w) => [w.threadId, w])), [workers]);

  function isFoldOpen(key: string, defaultOpen: boolean) {
    return key in folds ? folds[key] : defaultOpen;
  }

  function toggleFold(key: string, defaultOpen: boolean) {
    setFolds((prev) => ({ ...prev, [key]: !(key in prev ? prev[key] : defaultOpen) }));
  }

  const visible = useMemo(
    () =>
      blocks.filter(
        (b) => searching || !("activityGroupId" in b && b.activityGroupId && !folds[b.activityGroupId]),
      ),
    [blocks, folds, searching],
  );

  const lastBlock = visible.at(-1);
  const showActivity = running && pendingApprovals.length === 0;
  const activeTools = showActivity && !stopping && !liveStatusInfo.reasoningId &&
    lastBlock?.kind === "tools" && lastBlock.items.some((item) => item.status === "in_progress")
    ? lastBlock : undefined;
  const latestTurn = turns.at(-1);
  const startedAt = latestTurn && isTurnActivityLive(latestTurn.status, running, true, false)
    ? latestTurn.startedAt : undefined;

  const rows = useMemo(
    () =>
      visible.map((b) => {
        if (b.kind === "tools") {
          return {
            key: b.items[0].id,
            sources: b.items.map((it) => it.itemId),
            kind: b.kind,
            text: b.items.map((it) => it.arg + " " + it.output).join(" "),
          };
        }
        if (b.kind === "approval") {
          return {
            key: b.approval.id,
            kind: b.kind,
            text: b.approval.summary || b.approval.command || "",
            question: b.approval.kind === "question",
          };
        }
        if (b.kind === "subagent") {
          return {
            key: b.id,
            kind: b.kind,
            text: `${b.data.name} ${b.data.prompt} ${b.data.result}`,
          };
        }
        const text =
          "text" in b
            ? b.text
            : "title" in b
              ? b.title
              : "summary" in b
                ? b.summary || ""
                : (useThreadsStore.getState().itemsById[b.id]?.payload as MessagePayload)?.text || "";
        return {
          key: b.id,
          kind: b.kind,
          text,
          images: b.kind === "user" ? b.attachments?.filter((a) => a.kind === "image").length : undefined,
          createdAt: b.kind === "user" ? b.createdAt || b.turn?.startedAt : undefined,
        };
      }),
    [visible],
  );

  if (loading && !items.length) return <NativeChatLoadingCue />;
  if (loadError && !items.length) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6">
        <NativeChatEmptyState kind="error" agent={agent} />
        <p className="max-w-md text-center text-xs text-muted-foreground">{loadError}</p>
        {onRetryLoad && (
          <Button size="sm" onClick={onRetryLoad}>{msg("Retry")}</Button>
        )}
      </div>
    );
  }
  if (!blocks.length && !running) {
    return <NativeChatEmptyState kind={readOnly ? "history" : "empty"} agent={agent} />;
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <NativeChatTranscriptViewport
        onSearch={setSearching}
        threadId={thread?.id || ""}
        folds={folds}
        rows={rows}
        running={running}
        render={(idx) => {
          const block = visible[idx];
          if (block.kind === "subagent") {
            return <NativeChatSubagentRow threadId={thread?.id || ""} itemId={block.id} />;
          }

          if (block.kind === "turn-status") {
            const turn = block.turn;
            const foldId = block.foldId;
            return (
              <NativeChatTurnStatus
                workedSeconds={workedSeconds(turn.startedAt, turn.endedAt)}
                verdict={turnVerdict(turn.status)}
                expanded={foldId ? searching || isFoldOpen(foldId, false) : false}
                onToggleExpanded={foldId ? () => toggleFold(foldId, false) : undefined}
              />
            );
          }

          if (!searching && block.activityGroupId && !isFoldOpen(block.activityGroupId, false)) {
            return null;
          }

          if (block.kind === "status") {
            if (block.statusKind === "retry") {
              return (
                <NativeChatNoticeRow
                  tone="warning"
                  messageId={block.id}
                  text={retryNoticeText(agent, block.detail)}
                />
              );
            }
            return (
              <NativeChatDividerRow
                label={
                  block.statusKind === "background"
                    ? block.text === "A background agent needs you"
                      ? msg("A background agent needs you")
                      : msg("Background work finished")
                    : block.detail
                      ? `${block.text} · ${block.detail}`
                      : block.text
                }
              />
            );
          }

          if (block.kind === "history") {
            return (
              <div className="h-5 w-44 animate-pulse rounded bg-muted/50 px-2 text-2xs leading-5 text-chat-foreground-faint">
                {block.text}
              </div>
            );
          }

          const foldKey = rows[idx].key;

          if (block.kind === "approval") {
            const a = block.approval;
            const autoRule = Boolean(a.autoDecision || a.rule);
            const heading =
              a.kind === "question"
                ? a.decision === "cancelled" || a.decision === "deny"
                  ? msg("Question skipped")
                  : a.decision?.replace(/^answer:/, "") || msg("Answered")
                : a.decision === "cancelled"
                  ? msg("Cancelled")
                  : a.decision === "deny"
                    ? msg("Declined")
                    : autoRule
                      ? msg("Auto-approved{{v0}}", { v0: a.rule?.pattern ? ` (${a.rule.pattern})` : " by rule" })
                      : a.decision === "always"
                        ? msg("Always allowed")
                        : msg("Allowed");
            return (
              <NativeChatCardFrame
                avatar={
                  autoRule ? (
                    <ShieldCheck className="size-3.5 text-status-success" />
                  ) : undefined
                }
                heading={heading}
                title={a.summary}
              >
                <div className="flex flex-col gap-1 text-xs text-chat-foreground-faint">
                  {(a.command || a.paths?.length) && (
                    <span className="font-mono break-all">
                      {a.command || a.paths?.join(", ")}
                    </span>
                  )}
                  {a.feedback && (
                    <span className="text-chat-foreground">{msg("Feedback: ")}{a.feedback}</span>
                  )}
                </div>
              </NativeChatCardFrame>
            );
          }

          if (block.kind === "turn") {
            if (!block.turn) return null;
            const patches: Record<string, React.ReactNode> = {};
            for (const it of items) {
              if (it.turnId !== block.turn.id || it.kind !== "file_change") continue;
              for (const change of ((it.payload || {}) as FileChangePayload).changes || []) {
                if (change.path && change.diff) patches[change.path] = <InlineDiffBlock diff={change.diff} />;
              }
            }
            return (
              <NativeChatTurnRow
                thread={thread}
                turn={block.turn}
                after={block.after}
                patches={patches}
              />
            );
          }

          if (block.kind === "user") {
            const mail = parseAgentMail(block.text);
            if (mail) {
              const sender = workerByThread.get(mail.from);
              const senderThread = useThreadsStore.getState().threadsById[mail.from];
              return (
                <NativeChatAgentMailRow
                  mail={mail}
                  itemId={block.id}
                  senderName={sender?.title || senderThread?.title}
                  senderAgent={sender?.agent || senderThread?.provider}
                  forceOpen={searching}
                />
              );
            }
            const ctxSplit = block.text.split("\n\n--- Current review context ---\n");
            const mainText = ctxSplit[0];
            const ctxMatch = ctxSplit[1]?.match(/^File:\s*(.+)$/m);
            const lines = mainText.split("\n");
            const isLong = mainText.length > 600 || lines.length > 8;
            const folded = isLong && !searching && !folds[foldKey];
            const displayText = folded
              ? (lines.length > 8 ? lines.slice(0, 8).join("\n") : mainText.slice(0, 600)) + "…"
              : mainText;
            const ts = formatMessageTimestamp(block.createdAt, now, block.turn?.startedAt);
            return (
              <div
                key={idx}
                data-native-chat-message-author="user"
                data-native-chat-message-id={block.id}
                className="group relative flex flex-col items-end gap-0.5"
              >
                <NativeChatUserBubble className="select-text whitespace-pre-wrap">
                  {(ctxSplit.length > 1 || Boolean(block.attachments?.length)) && (
                    <div className="mb-1.5 flex flex-wrap gap-1.5">
                      {ctxSplit.length > 1 && (
                        <span className="attach-chip">
                          <Icon name="diff" size={12} />
                          {ctxMatch ? ctxMatch[1] : msg("Review context")}
                        </span>
                      )}
                      {block.attachments?.map((a, i) =>
                        a.kind === "image" && a.content ? (
                          <img
                            key={i}
                            src={`data:${a.mimeType || "image/png"};base64,${a.content}`}
                            alt={a.label || `Image ${i + 1}`}
                            className="size-16 rounded-md border border-border object-cover"
                          />
                        ) : (
                          <span className="attach-chip" key={i}>
                            {a.mimeType?.startsWith("video/") ? (
                              <FileVideo className="size-3" />
                            ) : a.mimeType?.startsWith("image/") ? (
                              <FileImage className="size-3" />
                            ) : (
                              <Icon
                                name={
                                  a.kind === "diff"
                                    ? "diff"
                                    : a.kind === "review_comments"
                                      ? "message"
                                      : "file"
                                }
                                size={12}
                              />
                            )}
                            {a.path?.startsWith("/") ? a.label || a.path : a.path || a.label || a.kind}
                          </span>
                        ),
                      )}
                    </div>
                  )}
                  <span>{displayText}</span>
                  {isLong && (
                    <button
                      type="button"
                      className="native-chat-fold-toggle mt-1.5 block text-xs font-medium text-chat-link hover:underline"
                      onClick={() => toggleFold(foldKey, false)}
                    >
                      {folds[foldKey] ? msg("Show less") : msg("Show full message")}
                    </button>
                  )}
                </NativeChatUserBubble>
                <div className="native-chat-row-actions">
                  {ts && <span className="px-1 text-2xs tabular-nums">{ts}</span>}
                  <CopyButton text={mainText} />
                  {!readOnly && (
                    <button
                      type="button"
                      aria-label={msg("Edit & resend")}
                      onClick={() => onEditPrompt(mainText)}
                    >
                      <Pencil />
                    </button>
                  )}
                  {!running && historyActions && block.historyAction && block.turn && (
                    <button
                      type="button"
                      aria-label={msg("Rewind to here")}
                      onClick={() => setRewind({ turn: block.turn!.id, text: mainText })}
                    >
                      <Undo2 />
                    </button>
                  )}
                </div>
              </div>
            );
          }

          if (block.kind === "thinking") {
            return (
              <NativeChatReasoningRow
                key={idx}
                id={block.id}
                durationMs={block.durationMs}
                streaming={block.streaming}
                open={searching || isFoldOpen(foldKey, false)}
                onToggle={() => toggleFold(foldKey, false)}
              />
            );
          }

          if (block.kind === "tools") {
            const open = searching || isFoldOpen(foldKey, false);
            const reviewTurn = thread?.workspaceId && block.after?.commit && block.turn && beforeCommits.has(block.turn.id)
              ? block.turn : undefined;
            return (
              <NativeChatToolRun
                key={idx}
                items={block.items}
                active={block === activeTools}
                startedAt={startedAt}
                asides={block.asides}
                open={open}
                forceLineOpen={searching}
                openLabel={reviewTurn ? msg("Open diff") : msg("Open file")}
                onToggle={() => toggleFold(foldKey, false)}
                onOpenPath={(item) => {
                  if (!item.path) return;
                  if (item.category === "fileChange" && reviewTurn && thread) {
                    openTurnChanges(thread, reviewTurn.id, item.path);
                  } else {
                    onOpenFile(item.path);
                  }
                }}
                renderDiff={(diff) => <InlineDiffBlock diff={diff} />}
              />
            );
          }

          if (block.kind === "plan") {
            const doneCount = block.steps.filter((s) => s.status === "completed").length;
            return (
              <NativeChatCardFrame
                heading={
                  block.steps.length
                    ? msg("Tasks {{v0}}/{{v1}}", { v0: doneCount, v1: block.steps.length })
                    : msg("Plan")
                }
                title={block.title !== "Plan" && block.title !== "Tasks" ? block.title : undefined}
              >
                {block.filePath && (
                  <button
                    type="button"
                    className="mb-1.5 font-mono text-xs text-chat-link hover:underline"
                    onClick={() => onOpenFile(block.filePath!)}
                  >
                    {block.filePath}
                  </button>
                )}
                <ul className="space-y-1 text-xs">
                  {block.steps.map((step, i) => (
                    <li
                      key={i}
                      className={`flex items-start gap-2 ${
                        step.status === "completed"
                          ? "text-chat-foreground-faint line-through"
                          : step.status === "in_progress"
                            ? "font-medium text-chat-foreground-strong"
                            : "text-chat-foreground"
                      }`}
                    >
                      <span aria-label={step.status} className="shrink-0">
                        {step.status === "completed"
                          ? "✓"
                          : step.status === "in_progress"
                            ? "◐"
                            : "○"}
                      </span>
                      <span>{step.text}</span>
                    </li>
                  ))}
                </ul>
              </NativeChatCardFrame>
            );
          }

          if (block.kind === "handoff") {
            return (
              <NativeChatCardFrame
                heading={msg("Hand off")}
                title={msg("Handed off from {{v0}} to {{v1}}", { v0: block.from, v1: block.to })}
              >
                <MarkdownContent text={block.summary} />
              </NativeChatCardFrame>
            );
          }

          if (block.kind === "error") {
            const notice = failureNotice({
              agent,
              code: block.code,
              failureKind: block.failureKind,
              message: block.text,
              details: block.details,
              model: thread?.model,
            });
            const resolved = Boolean(notice.setup && block.resolved);
            const setup = notice.setup;
            const offerContinue =
              notice.canContinue && !readOnly && !running && block.latestTurn && Boolean(onContinue);
            return (
              <NativeChatNoticeRow
                tone="error"
                messageId={block.id}
                text={notice.text}
                detail={notice.detail}
                resolved={resolved}
                action={
                  offerContinue ? (
                    <ActionButton type="button" size="xs" onClick={onContinue}>
                      <Play />
                      {msg("Continue")}
                    </ActionButton>
                  ) : null
                }
                footer={
                  setup && onSetup && !readOnly && !resolved ? (
                    <ActionButton
                      type="button"
                      size="lg"
                      className="h-auto min-h-10 max-w-full whitespace-normal"
                      onClick={() => onSetup(setup)}
                    >
                      {setup === "sign-in" ? msg("Sign in") : msg("Install")}
                    </ActionButton>
                  ) : null
                }
              />
            );
          }

          const ts = formatMessageTimestamp(block.createdAt, now, block.turn?.endedAt || block.turn?.startedAt);
          const isLatestResponse = idx === visible.length - 1 || (idx === visible.length - 2 && visible[visible.length - 1]?.kind === "turn");
          return (
            <div
              key={idx}
              data-native-chat-message-author="agent"
              data-intermediate={!block.historyAction && !isLatestResponse || undefined}
              data-native-chat-message-id={block.id}
              className="group relative max-w-full select-text text-sm leading-relaxed text-chat-foreground"
            >
              <StreamText id={block.id} />
              <div
                className={`native-chat-row-actions ${isLatestResponse ? "opacity-100" : ""}`}
              >
                <CopyButton
                  timestamp={ts}
                  text={() =>
                    (useThreadsStore.getState().itemsById[block.id]?.payload as MessagePayload)
                      ?.text || ""
                  }
                />
                {!running && historyActions && block.historyAction && block.turn && (
                  <button
                    type="button"
                    aria-label={msg("Fork from this response")}
                    onClick={() => void onHistory(block.turn!.id, true)}
                  >
                    <GitFork />
                  </button>
                )}
                {ts && (
                  <Hint label={block.durationLabel}>
                    <span className="px-1 text-2xs tabular-nums">{ts}</span>
                  </Hint>
                )}
              </div>
            </div>
          );
        }}
      >
        {showActivity && !activeTools && (
          <div className="mt-5">
            <NativeChatTurnActivityLine
              startedAt={startedAt}
              activityText={liveStatusInfo.liveLabel}
              thinking={Boolean(liveStatusInfo.reasoningId)}
              stopping={stopping}
              open={reasoningOpen}
              onOpenChange={setReasoningOpen}
              reasoning={
                liveStatusInfo.reasoningId ? (
                  <StreamText id={liveStatusInfo.reasoningId} />
                ) : undefined
              }
            />
          </div>
        )}
      </NativeChatTranscriptViewport>

      {openSubagentId && thread?.id && (
        <NativeChatSubagentPanel threadId={thread.id} itemId={openSubagentId} />
      )}

      {rewind && (
        <WorkspaceDialog
          label={msg("Rewind to this prompt?")}
          onDismiss={() => {
            if (!pending) setRewind(null);
          }}
        >
          <div className="modal-head">
            <h2>{msg("Rewind to this prompt?")}</h2>
          </div>
          <div className="modal-body">{msg("Later messages will be removed from this chat. Your files will keep their current contents.")}</div>
          <div className="modal-foot">
            <button className="btn" disabled={pending} onClick={() => setRewind(null)}>{msg("Cancel")}</button>
            <button
              className="btn primary"
              disabled={pending}
              onClick={async () => {
                setPending(true);
                try {
                  await onHistory(rewind.turn, false, rewind.text);
                  setRewind(null);
                } finally {
                  setPending(false);
                }
              }}
            >
              {msg("Rewind")}
            </button>
          </div>
        </WorkspaceDialog>
      )}
    </div>
  );
});
