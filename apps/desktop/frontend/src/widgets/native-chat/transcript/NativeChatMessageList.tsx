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
  SubagentPayload,
  Thread,
  Turn,
} from "../../../entities/session/model/types";
import { Icon } from "../../../shared/ui/Icon";
import { NativeChatCardFrame } from "./NativeChatCardFrame";
import { NativeChatUserBubble } from "./NativeChatUserBubble";
import { NativeChatDividerRow } from "./NativeChatDividerRow";
import { NativeChatTurnStatus } from "./NativeChatTurnStatus";
import { NativeChatTurnActivityLine } from "./NativeChatTurnActivityLine";
import { NativeChatNoticeRow } from "./NativeChatNoticeRow";
import { NativeChatAgentMailRow } from "./NativeChatAgentMailRow";
import { NativeChatToolRun } from "./NativeChatToolRun";
import {
  failureNotice,
  parseAgentMail,
  retryNoticeText,
  turnVerdict,
  workedSeconds,
} from "./lib/agent-cycle";
import {
  itemToToolEntries,
  toolLineVerb,
  toolLiveActivityText,
  type ToolEntry,
} from "./lib/tool-run-model";
import {
  AlertCircle,
  Check,
  Copy,
  GitFork,
  Loader2,
  Pencil,
  Play,
  ShieldCheck,
  Undo2,
  X,
} from "lucide-react";
import { Button } from "../../../shared/ui/WorkspaceControls";
import { Button as ActionButton } from "../../../shared/ui/button";
import { useWorkers } from "../../../shared/api/orchestration";
import { AnimatedHeight } from "../../../shared/ui/AnimatedHeight";
import { useSmoothStream } from "../../../shared/lib/smooth-stream";
import { MarkdownContent } from "./MarkdownContent";
import { NativeChatTranscriptViewport } from "./NativeChatTranscriptViewport";
import { openTurnChanges, NativeChatTurnRow } from "./NativeChatTurnRow";
import { useThreadsStore } from "../../../entities/session/model/threads-store";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import { useShallow } from "zustand/react/shallow";
import {
  formatDurationMs,
  formatMessageTimestamp,
} from "./lib/activity-summary";
import { isFailedTool, isTurnActivityLive } from "./lib/tool-activity";
import "./transcript.css";
import { NativeChatEmptyState } from "./NativeChatEmptyState";

const ANSI_PATTERN = /\x1b\[[0-9;]*[A-Za-z]/g;

function stripAnsi(raw: string) {
  return raw ? raw.replace(ANSI_PATTERN, "") : "";
}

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
  label = "Copy",
}: {
  text: string;
  label?: string;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      aria-label={copied ? msg("Copied") : label}
      className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
      onClick={() => {
        void copyText(text).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1500);
        });
      }}
    >
      {copied ? <Check className="size-3.5 text-status-success" /> : <Copy className="size-3.5" />}
    </button>
  );
}

function InlineDiffBlock({ diff }: { diff: string }) {
  const [copied, setCopied] = useState(false);
  const lines = diff.split("\n");
  return (
    <div className="native-chat-inline-diff relative overflow-hidden rounded-md border border-chat-code-border bg-chat-code-surface font-mono text-[11px]">
      <button
        type="button"
        aria-label={copied ? msg("Diff copied") : msg("Copy diff")}
        onClick={() => {
          void copyText(diff).then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1500);
          });
        }}
        className="absolute right-1.5 top-1.5 flex items-center gap-1 rounded bg-background/85 px-1.5 py-0.5 text-[10px] text-muted-foreground hover:text-foreground"
      >
        {copied ? <Check className="size-3 text-status-success" /> : <Copy className="size-3" />}
        {copied ? msg("Copied") : msg("Copy diff")}
      </button>
      <div className="max-h-64 overflow-auto py-1">
        {lines.map((line, i) => {
          const isAdd = line.startsWith("+") && !line.startsWith("+++");
          const isDel = line.startsWith("-") && !line.startsWith("---");
          const isHunk = line.startsWith("@@");
          return (
            <div
              key={i}
              className={`px-2 whitespace-pre-wrap break-all ${
                isAdd
                  ? "native-chat-diff-add"
                  : isDel
                    ? "native-chat-diff-del"
                    : isHunk
                      ? "native-chat-diff-hunk"
                      : "text-chat-code-foreground"
              }`}
            >
              {line || " "}
            </div>
          );
        })}
      </div>
    </div>
  );
}

type SubagentDisplay = {
  id: string;
  name: string;
  label?: string;
  status: string;
  prompt: string;
  result: string;
  durationMs?: number;
  tokenCount?: number;
};

type TimelineBlock =
  | { kind: "status"; id: string; text: string; statusKind?: string; detail?: string }
  | { kind: "subagent"; id: string; data: SubagentDisplay }
  | { kind: "history"; id: string; text: string }
  | { kind: "approval"; approval: Approval }
  | { kind: "turn"; id: string }
  | { kind: "user"; id: string; text: string; attachments?: Attachment[]; createdAt?: string }
  | { kind: "assistant"; id: string; createdAt?: string }
  | { kind: "thinking"; id: string; summary?: string; durationMs?: number; streaming?: boolean }
  | { kind: "tools"; items: ToolEntry[] }
  | { kind: "tool-failure"; items: ToolEntry[] }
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
  live: boolean;
  foldId?: string;
};
type RenderEntry = TimelineEntry | TurnStatusEntry;

const FOLDED_KINDS = new Set(["thinking", "tools", "tool-failure", "assistant", "status"]);

function parseSubagent(item: Item): SubagentDisplay {
  const raw = (item.payload || {}) as SubagentPayload & {
    Tool?: string;
    Prompt?: string;
    Result?: string;
    AgentsStates?: Record<string, { Status?: string; Message?: string }>;
  };
  const states = raw.agentsStates || raw.AgentsStates || {};
  const extra = Object.values(states)
    .map((s) => {
      const st = s as { status?: string; Status?: string; message?: string; Message?: string };
      return [st.status || st.Status, st.message || st.Message].filter(Boolean).join(" · ");
    })
    .filter(Boolean)
    .join("\n\n");
  const status =
    raw.status ||
    (item.status === "in_progress"
      ? "working"
      : item.status === "failed"
        ? "failed"
        : "completed");
  const primaryResult = raw.result || raw.Result || "";
  return {
    id: raw.id || item.id,
    name: raw.name || raw.tool || raw.Tool || "Subagent",
    label: raw.label,
    status,
    prompt: raw.prompt || raw.Prompt || "",
    result: primaryResult || extra,
    durationMs: raw.durationMs,
    tokenCount: raw.tokenCount,
  };
}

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
      blocks.push({ kind: "subagent", id: it.id, data: parseSubagent(it) });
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
      const failures = toolEntries.filter(isFailedTool);
      const successes = toolEntries.filter((tool) => !isFailedTool(tool));
      if (failures.length) blocks.push({ kind: "tool-failure", items: failures });
      if (successes.length) {
        const prev = blocks[blocks.length - 1];
        if (prev && prev.kind === "tools") {
          prev.items.push(...successes);
        } else {
          blocks.push({ kind: "tools", items: successes });
        }
      }
    }
  }
  for (const approval of remaining) blocks.push({ kind: "approval", approval });
  return blocks;
}

const StreamText = memo(function StreamText({ id, reasoning }: { id: string; reasoning?: boolean }) {
  const payload = useThreadsStore((s) => s.itemsById[id]?.payload) as ReasoningPayload | undefined;
  const streaming = useThreadsStore((s) => s.itemsById[id]?.status === "in_progress");
  const text = payload?.text || payload?.summary || "";
  const displayed = useSmoothStream(text, streaming);
  return <MarkdownContent text={displayed} itemId={id} />;
});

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
  onSetup?: () => void;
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
  const { data: workers = [] } = useWorkers();
  const structure = useThreadsStore(
    useShallow((s) =>
      (s.itemIdsByThread[thread?.id || ""] || []).map((id) => {
        const item = s.itemsById[id];
        return !item.preview &&
          item.status === "in_progress" &&
          (item.kind === "assistant_message" ||
            item.kind === "reasoning" ||
            item.kind === "command")
          ? id
          : item;
      }),
    ),
  );
  const items = useMemo(
    () => structure.map((it) => (typeof it === "string" ? useThreadsStore.getState().itemsById[it] : it)),
    [structure],
  );
  const [subagentSheet, setSubagentSheet] = useState<SubagentDisplay | null>(null);
  const [rewind, setRewind] = useState<{ turn: string; text: string } | null>(null);
  const [pending, setPending] = useState(false);
  const [searching, setSearching] = useState(false);
  const [folds, setFolds] = useState<Record<string, boolean>>({});
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!subagentSheet) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSubagentSheet(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [subagentSheet]);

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
      const after = checkpoints.find((cp) => cp.turnId === turn.id && cp.phase === "after");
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
      const statusEntry: TurnStatusEntry = {
        kind: "turn-status",
        id: "turn-status-" + turn.id,
        turn,
        live: liveActivity,
        foldId,
      };
      const promptIndex = turnBlocks.findIndex((block) => block.kind === "user");
      if (promptIndex < 0) ordered.push(statusEntry);
      for (const [b, block] of turnBlocks.entries()) {
        ordered.push(foldId && b !== answer && FOLDED_KINDS.has(block.kind) ? { ...block, activityGroupId: foldId } : block);
        if (b === promptIndex) ordered.push(statusEntry);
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
  }, [language, items, approvals, checkpoints, turns, running, agent, turnDiffSummaryHidden]);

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

  const rows = useMemo(
    () =>
      visible.map((b) => {
        if (b.kind === "tools" || b.kind === "tool-failure") {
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
        };
      }),
    [visible],
  );

  if (loading && !items.length) return <NativeChatEmptyState kind="loading" agent={agent} />;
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
        key={thread?.id}
        rows={rows}
        running={running}
        render={(idx) => {
          const block = visible[idx];
          if (block.kind === "subagent") {
            const d = block.data;
            const isLive = d.status === "working";
            const isFailed = d.status === "failed" || d.status === "stopped";
            const dur = formatDurationMs(d.durationMs);
            return (
              <button
                type="button"
                className="group flex w-fit max-w-full items-center gap-2 rounded-lg border border-border/70 bg-muted/30 px-2.5 py-1 text-left text-xs text-chat-foreground hover:bg-accent"
                onClick={() => setSubagentSheet(d)}
              >
                {isLive ? (
                  <Loader2 className="size-3.5 shrink-0 animate-spin text-amber-500" />
                ) : isFailed ? (
                  <AlertCircle className="size-3.5 shrink-0 text-destructive" />
                ) : (
                  <Check className="size-3.5 shrink-0 text-status-success" />
                )}
                <span className={`truncate font-medium ${isLive ? "shimmer" : ""}`}>{msg("Subagent · ")}{d.name}
                </span>
                {d.label && isLive && (
                  <span className="truncate text-chat-foreground-faint">{d.label}</span>
                )}
                {dur && <span className="shrink-0 tabular-nums text-chat-foreground-faint">{dur}</span>}
                {d.tokenCount ? (
                  <span className="shrink-0 tabular-nums text-chat-foreground-faint">
                    {Math.round(d.tokenCount / 1000)}{msg("k tok")}</span>
                ) : null}
              </button>
            );
          }

          if (block.kind === "turn-status") {
            const turn = block.turn;
            const worked = block.live ? null : workedSeconds(turn.startedAt, turn.endedAt);
            if (!block.live && worked == null) return null;
            const foldId = block.foldId;
            return (
              <NativeChatTurnStatus
                startedAt={turn.startedAt}
                workedSeconds={worked}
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
                label={block.detail ? `${block.text} · ${block.detail}` : block.text}
              />
            );
          }

          if (block.kind === "history") {
            return (
              <div className="h-5 w-44 animate-pulse rounded bg-muted/50 px-2 text-[11px] leading-5 text-chat-foreground-faint">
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
                            {a.path || a.label || a.kind}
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
                  {ts && <span className="px-1 text-[11px] tabular-nums">{ts}</span>}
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
            const open = searching || isFoldOpen(foldKey, false);
            const dur = formatDurationMs(block.durationMs);
            const label = block.streaming
              ? msg("Reasoning")
              : dur
                ? msg("Thought for {{v0}}", { v0: dur })
                : msg("Thought");
            return (
              <div key={idx} className="min-w-0">
                <button
                  type="button"
                  data-native-chat-disclosure
                  className="group flex min-h-6 min-w-0 items-center gap-1.5 rounded-md py-0.5 text-left text-sm leading-relaxed text-chat-foreground-faint hover:text-chat-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  aria-expanded={open}
                  onClick={() => toggleFold(foldKey, false)}
                >
                  <Icon name="bulb" size={14} />
                  <span className={block.streaming ? "shimmer" : ""}>{label}</span>
                  {block.summary && !open && (
                    <span className="min-w-0 truncate text-xs text-chat-foreground-faint/80">
                      · {block.summary}
                    </span>
                  )}
                  <Icon
                    name="chevRight"
                    size={12}
                    className={open ? "rotate-90 transition-transform" : "transition-transform"}
                  />
                </button>
                <AnimatedHeight open={open}>
                  <div className="mt-1 max-h-80 overflow-y-auto border-l border-chat-code-border pl-3.5 text-xs text-chat-foreground-faint">
                    <StreamText id={block.id} reasoning />
                  </div>
                </AnimatedHeight>
              </div>
            );
          }

          if (block.kind === "tools") {
            const open = searching || isFoldOpen(foldKey, false);
            return (
              <NativeChatToolRun
                key={idx}
                items={block.items}
                open={open}
                forceLineOpen={searching}
                onToggle={() => toggleFold(foldKey, false)}
                onOpenPath={(item) => {
                  if (!item.path) return;
                  const canReview =
                    item.category === "fileChange" &&
                    !!block.turn &&
                    ["before", "after"].every((phase) =>
                      checkpoints.some(
                        (cp) => cp.turnId === block.turn?.id && cp.phase === phase && cp.commit,
                      ),
                    );
                  if (canReview && block.turn && thread) {
                    openTurnChanges(thread, block.turn.id, item.path);
                  } else {
                    onOpenFile(item.path);
                  }
                }}
                renderDiff={(diff) => <InlineDiffBlock diff={diff} />}
              />
            );
          }

          if (block.kind === "tool-failure") {
            return (
              <div role="alert" className="flex flex-col gap-2">
                {block.items.map((item) => {
                  const verb = toolLineVerb(item);
                  return (
                    <NativeChatCardFrame
                      key={item.id}
                      avatar={<AlertCircle className="size-4 text-destructive" />}
                      heading={msg("Tool failed")}
                      title={item.arg ? `${verb}: ${item.arg}` : verb}
                    >
                      <div className="flex flex-col gap-1.5">
                        {item.exitCode !== undefined && (
                          <span className="text-xs font-medium text-destructive">
                            {msg("Exit code ")}
                            {item.exitCode}
                          </span>
                        )}
                        {item.output && (
                          <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md bg-chat-code-surface p-2 font-mono text-xs">
                            {stripAnsi(item.output)}
                          </pre>
                        )}
                      </div>
                    </NativeChatCardFrame>
                  );
                })}
              </div>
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
                  notice.setup && onSetup && !readOnly && !resolved ? (
                    <ActionButton
                      type="button"
                      size="lg"
                      className="h-auto min-h-10 max-w-full whitespace-normal"
                      onClick={onSetup}
                    >
                      {notice.setup === "sign-in" ? msg("Sign in") : msg("Install")}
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
              data-native-chat-message-id={block.id}
              className="group relative max-w-full select-text text-sm leading-relaxed text-chat-foreground"
            >
              <StreamText id={block.id} />
              <div
                className={`native-chat-row-actions ${isLatestResponse ? "opacity-100" : ""}`}
              >
                <CopyButton
                  text={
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
                {ts && <span className="px-1 text-[11px] tabular-nums">{ts}</span>}
              </div>
            </div>
          );
        }}
      >
        {running && pendingApprovals.length === 0 && (
          <div className="mt-5">
            <NativeChatTurnActivityLine
              activityText={liveStatusInfo.liveLabel}
              thinking={Boolean(liveStatusInfo.reasoningId)}
              stopping={stopping}
              open={reasoningOpen}
              onOpenChange={setReasoningOpen}
              reasoning={
                liveStatusInfo.reasoningId ? (
                  <StreamText id={liveStatusInfo.reasoningId} reasoning />
                ) : undefined
              }
            />
          </div>
        )}
      </NativeChatTranscriptViewport>

      {subagentSheet && (
        <div
          data-native-chat-subagent-sheet="true"
          className="absolute inset-0 z-30 flex flex-col justify-end bg-black/35"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSubagentSheet(null);
          }}
        >
          <div className="native-chat-subagent-sheet flex max-h-[80%] flex-col overflow-hidden rounded-t-xl border-t border-border bg-chat-canvas shadow-xl">
            <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-2.5 text-xs">
              <div className="flex min-w-0 items-center gap-2">
                <button
                  type="button"
                  aria-label={msg("Back to main agent")}
                  onClick={() => setSubagentSheet(null)}
                  className="shrink-0 rounded px-1 py-0.5 text-chat-foreground-faint hover:bg-accent hover:text-chat-foreground"
                >
                  {msg("Main agent")}
                </button>
                <span className="text-chat-foreground-faint">/</span>
                <span className="truncate font-semibold text-chat-foreground-strong">
                  {subagentSheet.name}
                </span>
                {formatDurationMs(subagentSheet.durationMs) && (
                  <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">
                    {formatDurationMs(subagentSheet.durationMs)}
                  </span>
                )}
                {subagentSheet.tokenCount ? (
                  <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">
                    {Math.round(subagentSheet.tokenCount / 1000)}{msg("k tokens")}</span>
                ) : null}
              </div>
              <button
                type="button"
                aria-label={msg("Close subagent details")}
                onClick={() => setSubagentSheet(null)}
                className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <X className="size-4" />
              </button>
            </div>
            <div className="scrollbar-sleek flex-1 space-y-3 overflow-y-auto p-4 text-sm">
              {subagentSheet.prompt && (
                <div className="rounded-xl border border-chat-user-border bg-chat-user-surface px-3.5 py-2.5 text-xs">
                  <div className="mb-1 font-medium text-chat-foreground-faint">{msg("Prompt")}</div>
                  <div className="whitespace-pre-wrap">{subagentSheet.prompt}</div>
                </div>
              )}
              {subagentSheet.result ? (
                <MarkdownContent text={subagentSheet.result} />
              ) : (
                <p className="text-xs text-chat-foreground-faint">
                  {subagentSheet.status === "working"
                    ? msg("Subagent is still working…")
                    : msg("No output recorded.")}
                </p>
              )}
            </div>
          </div>
        </div>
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
