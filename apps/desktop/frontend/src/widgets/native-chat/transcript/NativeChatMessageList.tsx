import { isAbsoluteFilePath } from "../../../shared/lib/local-path";
import { useLanguage } from "../../../shared/i18n/language";
import { msg } from "../../../shared/i18n/use-translate";
import { providerDisplayName } from "../../../entities/provider/model/types";
import { WorkspaceDialog } from "../../../shared/ui/ActionDialog";
import { memo, useEffect, useMemo, useState, type Ref } from "react";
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
import { NativeChatUserMessageBody } from "./NativeChatUserMessageBody";
import { NativeChatUserBubble } from "./NativeChatUserBubble";
import { NativeChatDividerRow } from "./NativeChatDividerRow";
import { NativeChatTurnStatus } from "./NativeChatTurnStatus";
import { NativeChatTurnActivityLine } from "./NativeChatTurnActivityLine";
import { NativeChatNoticeRow } from "./NativeChatNoticeRow";
import { NativeChatAgentMailRow } from "./NativeChatAgentMailRow";
import { NativeChatToolRun } from "./NativeChatToolRun";
import { NativeChatReasoningRow, StreamText, teamReportText } from "./NativeChatReasoningRow";
import { groupWorkRuns, type ToolRunAsides } from "./lib/work-runs";
import {
  failureNotice,
  sameModelFailure,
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
  ArrowUp,
  Check,
  Copy,
  FileImage,
  FileVideo,
  GitFork,
  Pencil,
  Play,
  Reply,
  ShieldCheck,
  History,
} from "lucide-react";
import { Button } from "../../../shared/ui/WorkspaceControls";
import { Button as ActionButton } from "../../../shared/ui/button";
import { useWorkerIndex } from "../../../shared/api/orchestration";
import { AnimatedHeight } from "../../../shared/ui/AnimatedHeight";
import { parseReply } from "../composer/model/reply";
import { ChatGallery, ChatThumbnail } from "../images/ChatGallery";
import { attachmentImage, responseImage } from "../images/chat-images";
import { MarkdownContent } from "./MarkdownContent";
import { providerMarkdown } from "./lib/provider-markdown";
import {
  continuesTable,
  messageText,
  type MarkdownPart,
} from "./lib/chat-markdown";
import { NativeChatDiffLines } from "./NativeChatDiffCard";
import {
  NativeChatTranscriptViewport,
  retainedFolds,
} from "./NativeChatTranscriptViewport";
import { NativeChatLoadingCue } from "./NativeChatLoadingCue";
import { openTurnChanges, NativeChatTurnRow } from "./NativeChatTurnRow";
import {
  useThreadsStore,
  type ChatReply,
} from "../../../entities/session/model/threads-store";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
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

function ReplyButton({ onClick }: { onClick: () => void }) {
  const label = msg("Reply");
  return (
    <Hint label={label}>
      <button
        type="button"
        data-native-chat-reply-action=""
        aria-label={label}
        onClick={onClick}
      >
        <Reply />
      </button>
    </Hint>
  );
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
        {copied ? (
          <Check className="size-3.5 text-status-success" />
        ) : (
          <Copy className="size-3.5" />
        )}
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
        {copied ? (
          <Check className="size-3 text-status-success" />
        ) : (
          <Copy className="size-3" />
        )}
        {copied ? msg("Copied") : msg("Copy diff")}
      </button>
      <div className="max-h-64 overflow-auto py-0.5 scrollbar-sleek">
        <NativeChatDiffLines diff={diff} />
      </div>
    </div>
  );
}

type TimelineBlock =
  | {
      kind: "status";
      id: string;
      text: string;
      statusKind?: string;
      detail?: string;
    }
  | { kind: "subagent"; id: string; data: SubagentView }
  | { kind: "history"; id: string; text: string }
  | { kind: "approval"; approval: Approval }
  | { kind: "turn"; id: string }
  | {
      kind: "user";
      id: string;
      preview?: boolean;
      text: string;
      attachments?: Attachment[];
      createdAt?: string;
    }
  | {
      kind: "assistant";
      id: string;
      commentary?: boolean;
      earlier?: string[];
      attachments?: Attachment[];
      prefix?: MarkdownPart[];
      preview?: boolean;
      createdAt?: string;
      durationLabel?: string;
    }
  | {
      kind: "thinking";
      id: string;
      summary?: string;
      durationMs?: number;
      streaming?: boolean;
      hasText: boolean;
    }
  | { kind: "tools"; items: ToolEntry[]; asides?: ToolRunAsides }
  | {
      kind: "plan";
      id: string;
      error?: string;
      title: string;
      filePath?: string;
      steps: Array<{ text: string; status: string }>;
    }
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
  const remaining = new Set(
    approvals.filter((a) => a.status !== "pending" && a.decision),
  );
  for (const [index, it] of items.entries()) {
    for (const approval of remaining) {
      if (approval.itemId === it.id) {
        blocks.push({ kind: "approval", approval });
        remaining.delete(approval);
      }
    }
    if (
      it.preview &&
      it.kind !== "user_message" &&
      it.kind !== "assistant_message"
    ) {
      blocks.push({ kind: "history", id: it.id, text: "" });
      continue;
    }
    if (it.kind === "user_message") {
      const msg = (it.payload || {}) as MessagePayload;
      blocks.push({
        kind: "user",
        id: it.id,
        preview: it.preview,
        text: msg.text || "",
        attachments: msg.attachments,
        createdAt: it.createdAt,
      });
    } else if (it.kind === "assistant_message") {
      const message = it.payload as MessagePayload;
      const prior = blocks.at(-1);
      const previous = items[index - 1];
      let prefix: MarkdownPart[] | undefined;
      if (
        prior?.kind === "assistant" &&
        prior.id === previous?.id &&
        !it.preview &&
        !prior.preview &&
        previous.status === "completed"
      ) {
        const priorMessage = previous.payload as MessagePayload;
        const last = (priorMessage?.text ?? "").replace(/[\r\n]+$/, "");
        const next = message?.text ?? "";
        if (
          !prior.attachments?.length &&
          !priorMessage?.memorySources?.length &&
          continuesTable(messageText(prior.prefix, last), next)
        ) {
          prefix = [
            ...(prior.prefix ?? []),
            { id: previous.id, text: last.replace(/^[\r\n]+/, "") },
          ];
          blocks.pop();
        }
      }
      blocks.push({
        kind: "assistant",
        id: it.id,
        prefix,
        preview: it.preview,
        createdAt: it.createdAt,
        attachments: message?.attachments,
        commentary: message?.phase === "commentary",
      });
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
      const previous = blocks.at(-1);
      if (previous?.kind === "error" && previous.turnId === it.turnId &&
          sameModelFailure({ ...previous, message: previous.text }, err)) {
        previous.details ||= err.details;
        if (previous.code === "provider_error" && err.code) previous.code = err.code;
        continue;
      }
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
        error:
          it.status === "failed"
            ? plan.error || msg("Plan update failed")
            : undefined,
        filePath: plan.filePath,
        steps: plan.steps || [],
      });
    } else if (it.kind === "handoff") {
      const h = (it.payload || {}) as HandoffPayload;
      blocks.push({
        kind: "handoff",
        id: it.id,
        from: h.fromProvider
          ? providerDisplayName(h.fromProvider)
          : "previous provider",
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
  onHistory: (
    turn: string,
    fork: boolean,
    text?: string,
    attachments?: Attachment[],
  ) => Promise<void>;
  onReply?: (reply: ChatReply) => void;
  revealMessage?: Ref<(id: string) => void>;
  onEditPrompt: (text: string, attachments?: Attachment[]) => void;
  turns: Turn[];
  running: boolean;
  followLatestKey?: string;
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
  followLatestKey,
  loading,
  loadError,
  onRetryLoad,
  historyActions,
  onHistory,
  onEditPrompt,
  onReply,
  revealMessage,
  onOpenFile,
  onContinue,
  onSetup,
  agent = "the agent",
  stopping = false,
}: NativeChatMessageListProps) {
  const language = useLanguage();
  const turnDiffSummaryHidden = useWorkspaceStore(
    (s) => s.turnDiffSummaryHidden,
  );
  const { data: workers = [] } = useWorkerIndex();
  const hasEarlier = useThreadsStore(
    (s) => !!s.historyBefore[thread?.id || ""],
  );
  const historyAfter = useThreadsStore((s) => s.historyAfter[thread?.id || ""]);
  const itemIds = useThreadsStore((s) => s.itemIdsByThread[thread?.id || ""]);
  const teamWorker = thread?.teamRole === "implementation" || thread?.teamRole === "review";
  const items = useMemo(() => {
    const { itemsById } = useThreadsStore.getState();
    return (itemIds ?? [])
      .map((id) => itemsById[id])
      .filter((item) => {
        if (item?.kind === "user_message" && (item.payload as MessagePayload)?.teamResult) return false;
        if (!item || item.preview || item.kind !== "assistant_message")
          return !!item;
        const message = item.payload as MessagePayload;
        return (
          message?.text?.trim() ||
          message?.attachments?.length ||
          message?.memorySources?.length
        );
      });
  }, [itemIds]);
  const openSubagentId = useSubagentPanelStore((s) =>
    thread?.id ? s.openByThread[thread.id] : undefined,
  );
  const [rewind, setRewind] = useState<{
    turn: string;
    text: string;
    attachments?: Attachment[];
  } | null>(null);
  const [pending, setPending] = useState(false);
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
      if (checkpoint.phase === "before" && checkpoint.commit)
        beforeCommits.add(checkpoint.turnId);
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
    const lastCompleted = liveTurns.reduce(
      (n, turn, index) => (turn.status === "completed" ? index : n),
      -1,
    );
    for (const [i, turn] of liveTurns.entries()) {
      const turnItems = byTurn.get(turn.id) || [];
      const after = afterByTurn.get(turn.id);
      const firstPrompt = turnItems.find(
        (it) => it.kind === "user_message",
      )?.id;
      const lastResponse = turnItems
        .slice()
        .reverse()
        .find((it) => it.kind === "assistant_message")?.id;
      const hasInProgressItem = turnItems.some(
        (item) => item.status === "in_progress",
      );
      const latestTurn = i === liveTurns.length - 1;
      const liveActivity = isTurnActivityLive(
        turn.status,
        running,
        latestTurn,
        hasInProgressItem,
      );
      const turnBlocks: TimelineEntry[] = buildBlocks(
        turnItems,
        approvals.filter((a) => a.turnId === turn.id),
      )
        .filter(
          (block) =>
            !(
              liveActivity &&
              latestTurn &&
              block.kind === "thinking" &&
              block.streaming
            ),
        )
        .filter(
          (block) =>
            block.kind !== "error" ||
            !failureNotice({
              agent,
              code: block.code,
              failureKind: block.failureKind,
            }).hidden,
        )
        .map((block) => ({
          ...block,
          turn,
          after,
          latestTurn,
          resolved: block.kind === "error" && i < lastCompleted,
          historyAction:
            "id" in block &&
            (block.id === firstPrompt || block.id === lastResponse),
        }));
      let answer = -1;
      for (let b = turnBlocks.length - 1; b >= 0; b--) {
        if (
          turnBlocks[b].kind === "assistant" ||
          turnBlocks[b].kind === "error"
        ) {
          answer = b;
          break;
        }
      }
      const response = turnBlocks[answer];
      let firstAnswer = answer;
      if (
        !liveActivity &&
        response?.kind === "assistant" &&
        !response.commentary
      ) {
        const earlier: string[] = [];
        while (firstAnswer > 0) {
          const part = turnBlocks[firstAnswer - 1];
          if (part.kind !== "assistant" || part.commentary) break;
          const text = (
            useThreadsStore.getState().itemsById[part.id]
              ?.payload as MessagePayload
          )?.text;
          if (text) earlier.push(messageText(part.prefix, text));
          firstAnswer--;
        }
        if (earlier.length) response.earlier = earlier.reverse();
      }
      const isActivity = (block: TimelineEntry, b: number) =>
        (b < firstAnswer || b > answer) && FOLDED_KINDS.has(block.kind);
      const folding = !liveActivity && turnBlocks.some(isActivity);
      const foldId = folding ? `turn-fold-${turn.id}` : undefined;
      const showStatus =
        !liveActivity && (folding || turnVerdict(turn.status) !== "success");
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
      const promptIndex = turnBlocks.findIndex(
        (block) => block.kind === "user",
      );
      if (showStatus && promptIndex < 0) ordered.push(statusEntry);
      for (const [b, block] of turnBlocks.entries()) {
        ordered.push(
          foldId && isActivity(block, b)
            ? { ...block, activityGroupId: foldId }
            : block,
        );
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
  }, [
    language,
    items,
    approvals,
    afterByTurn,
    turns,
    running,
    agent,
    turnDiffSummaryHidden,
  ]);

  const pendingApprovals = useMemo(
    () => approvals.filter((a) => a.status === "pending"),
    [approvals],
  );

  const liveStatusInfo = useMemo(() => {
    const activeTurn = turns.at(-1);
    const turnItems = activeTurn
      ? items.filter((it) => it.turnId === activeTurn.id)
      : [];
    const inProgress = [...turnItems]
      .reverse()
      .find((it) => it.status === "in_progress");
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

  const workerByThread = useMemo(
    () => new Map(workers.map((w) => [w.threadId, w])),
    [workers],
  );

  function isFoldOpen(key: string, defaultOpen: boolean) {
    return key in folds ? folds[key] : defaultOpen;
  }

  function toggleFold(key: string, defaultOpen: boolean) {
    setFolds((prev) => ({
      ...prev,
      [key]: !(key in prev ? prev[key] : defaultOpen),
    }));
  }

  const lastBlock = blocks.at(-1);
  const showActivity = running && pendingApprovals.length === 0;
  const activeTools =
    showActivity &&
    !stopping &&
    !liveStatusInfo.reasoningId &&
    lastBlock?.kind === "tools" &&
    lastBlock.items.some((item) => item.status === "in_progress")
      ? lastBlock
      : undefined;
  const latestTurn = turns.at(-1);
  const startedAt =
    latestTurn && isTurnActivityLive(latestTurn.status, running, true, false)
      ? latestTurn.startedAt
      : undefined;

  const rows = useMemo(
    () =>
      blocks
        .map((b) => {
          if (b.kind === "tools") {
            const thoughts = b.asides
              ? [...Object.values(b.asides.before).flat(), ...b.asides.after]
              : [];
            const sources = [
              ...new Set([
                ...b.items.map((it) => it.itemId),
                ...thoughts.map((ref) => ref.id),
              ]),
            ];
            return { key: b.items[0].id, sources, kind: b.kind, text: "" };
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
          let text = "";
          if (b.kind === "plan") {
            text =
              b.error ||
              [b.title, b.filePath, ...b.steps.map((step) => step.text)]
                .filter(Boolean)
                .join("\n");
          } else if (b.kind === "user") {
            text = b.text.split("\n\n--- Current review context ---\n", 1)[0];
          } else if (b.kind === "assistant" || b.kind === "thinking") {
            const payload = useThreadsStore.getState().itemsById[b.id]
              ?.payload as ReasoningPayload;
            text = payload?.text || payload?.summary || "";
            if (b.kind === "assistant") text = messageText(b.prefix, text);
          } else if (b.kind === "handoff") {
            text = b.summary;
          } else if ("text" in b) {
            text = b.text;
          }
          return {
            key: b.id,
            kind: b.kind,
            sources:
              b.kind === "assistant" && b.prefix
                ? [...b.prefix.map((part) => part.id), b.id]
                : undefined,
            preview: b.kind === "history" || ("preview" in b && b.preview),
            text,
            images:
              b.kind === "user"
                ? b.attachments?.filter((a) => a.kind === "image").length
                : undefined,
            createdAt:
              b.kind === "user" ? b.createdAt || b.turn?.startedAt : undefined,
          };
        })
        .map((row, index) => {
          const block = blocks[index];
          return "activityGroupId" in block
            ? { ...row, groupId: block.activityGroupId }
            : row;
        }),
    [blocks],
  );

  const gap = useMemo(() => {
    if (!historyAfter) return undefined;
    const split = items.findIndex((item) => item.id === historyAfter);
    if (split < 0) return undefined;
    const later = new Set(items.slice(split + 1).map((item) => item.id));
    return rows.find(
      (row) => later.has(row.key) || row.sources?.some((id) => later.has(id)),
    )?.key;
  }, [items, rows, historyAfter]);

  if (loading && !items.length) return <NativeChatLoadingCue />;
  if (loadError && !items.length) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6">
        <NativeChatEmptyState kind="error" agent={agent} />
        <p className="max-w-md text-center text-xs text-muted-foreground">
          {loadError}
        </p>
        {onRetryLoad && (
          <Button size="sm" onClick={onRetryLoad}>
            {msg("Retry")}
          </Button>
        )}
      </div>
    );
  }
  if (!blocks.length && !running && !hasEarlier) {
    return (
      <NativeChatEmptyState
        kind={readOnly ? "history" : "empty"}
        agent={agent}
      />
    );
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <ChatGallery key={thread?.id} thread={thread}>
        <NativeChatTranscriptViewport
          revealMessage={revealMessage}
          threadId={thread?.id || ""}
          folds={folds}
          rows={rows}
          gap={gap}
          hasEarlier={hasEarlier}
          running={running}
          followLatestKey={followLatestKey}
          render={(idx, { searching, expandedGroup, scrollToTop }) => {
            const block = blocks[idx];
            if (block.kind === "subagent") {
              return (
                <NativeChatSubagentRow
                  threadId={thread?.id || ""}
                  itemId={block.id}
                />
              );
            }

            if (block.kind === "turn-status") {
              const turn = block.turn;
              const foldId = block.foldId;
              return (
                <NativeChatTurnStatus
                  workedSeconds={workedSeconds(turn.startedAt, turn.endedAt)}
                  verdict={turnVerdict(turn.status)}
                  expanded={
                    foldId
                      ? foldId === expandedGroup || isFoldOpen(foldId, false)
                      : false
                  }
                  onToggleExpanded={
                    foldId ? () => toggleFold(foldId, false) : undefined
                  }
                />
              );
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

            if (
              block.kind === "history" ||
              ("preview" in block && block.preview)
            ) {
              return (
                <div
                  data-native-chat-preview={block.id}
                  className="select-none text-sm text-chat-foreground-faint"
                >
                  {rows[idx].text && (
                    <div className="line-clamp-3">{rows[idx].text}…</div>
                  )}
                  <span className="text-xs">{msg("Loading message…")}</span>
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
                        ? msg("Auto-approved{{v0}}", {
                            v0: a.rule?.pattern
                              ? ` (${a.rule.pattern})`
                              : " by rule",
                          })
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
                      <span className="text-chat-foreground">
                        {msg("Feedback: ")}
                        {a.feedback}
                      </span>
                    )}
                  </div>
                </NativeChatCardFrame>
              );
            }

            if (block.kind === "turn") {
              if (!block.turn) return null;
              const patches: Record<string, React.ReactNode> = {};
              for (const it of items) {
                if (
                  it.turnId !== block.turn.id ||
                  it.kind !== "file_change" ||
                  it.status !== "completed"
                )
                  continue;
                for (const change of ((it.payload || {}) as FileChangePayload)
                  .changes || []) {
                  if (change.path && change.diff)
                    patches[change.path] = (
                      <InlineDiffBlock diff={change.diff} />
                    );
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
                const senderThread =
                  useThreadsStore.getState().threadsById[mail.from];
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
              const ctxSplit = block.text.split(
                "\n\n--- Current review context ---\n",
              );
              const mainText = ctxSplit[0];
              const ctxMatch = ctxSplit[1]?.match(/^File:\s*(.+)$/m);
              const { body, reply } = parseReply(mainText);
              const ts = formatMessageTimestamp(
                block.createdAt,
                now,
                block.turn?.startedAt,
              );
              return (
                <div
                  key={idx}
                  data-native-chat-message-author="user"
                  data-native-chat-message-id={block.id}
                  className="group relative flex flex-col items-end gap-0.5"
                >
                  <NativeChatUserBubble className="select-text">
                    {(ctxSplit.length > 1 ||
                      Boolean(block.attachments?.length)) && (
                      <div className="mb-1.5 flex flex-wrap gap-1.5">
                        {ctxSplit.length > 1 && (
                          <span className="attach-chip">
                            <Icon name="diff" size={12} />
                            {ctxMatch ? ctxMatch[1] : msg("Review context")}
                          </span>
                        )}
                        {block.attachments?.map((a, i) => {
                          const image = attachmentImage(block.id, i, a);
                          return image ? (
                            <ChatThumbnail key={i} image={image} attachment />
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
                              {isAbsoluteFilePath(a.path)
                                ? a.label || a.path
                                : a.path || a.label || a.kind}
                            </span>
                          );
                        })}
                      </div>
                    )}
                    {reply && (
                      <details
                        className="group/quote mb-1.5 min-w-0 text-xs text-chat-foreground-faint"
                        open={searching || undefined}
                        data-native-chat-quoted-reply=""
                      >
                        <summary className="flex cursor-pointer items-center gap-1">
                          <Reply className="size-3 shrink-0" />
                          <span className="shrink-0" data-chat-find-skip="">
                            {reply.author === "user"
                              ? msg("Replied to your message")
                              : msg("Replied to {{v0}}", {
                                  v0: reply.agentLabel,
                                })}
                          </span>
                          <span aria-hidden className="group-open/quote:hidden">
                            ·
                          </span>
                          <span
                            className="min-w-0 truncate group-open/quote:hidden"
                            data-chat-find-skip=""
                          >
                            {reply.text.split("\n").find((line) => line.trim())}
                          </span>
                        </summary>
                        <div className="mt-1 whitespace-pre-wrap">
                          {reply.text}
                        </div>
                      </details>
                    )}
                    <NativeChatUserMessageBody
                      text={body}
                      open={isFoldOpen(foldKey, false)}
                      searching={searching}
                      onToggle={() => toggleFold(foldKey, false)}
                      onRefold={scrollToTop}
                    />
                  </NativeChatUserBubble>
                  <div className="native-chat-row-actions">
                    {!readOnly && (
                      <Hint label={msg("Edit & resend")}>
                        <button
                          type="button"
                          aria-label={msg("Edit & resend")}
                          onClick={() =>
                            onEditPrompt(mainText, block.attachments)
                          }
                        >
                          <Pencil />
                        </button>
                      </Hint>
                    )}
                    {mainText && <CopyButton text={mainText} />}
                    {!readOnly && onReply && body.trim() && (
                      <ReplyButton
                        onClick={() =>
                          onReply({ id: block.id, author: "user", text: body })
                        }
                      />
                    )}
                    {ts && (
                      <span
                        tabIndex={0}
                        className="whitespace-nowrap text-xs tabular-nums"
                      >
                        {ts}
                      </span>
                    )}
                    {!running &&
                      historyActions &&
                      block.historyAction &&
                      block.turn && (
                        <Hint label={msg("Rewind to here")}>
                          <button
                            type="button"
                            aria-label={msg("Rewind to here")}
                            onClick={() =>
                              setRewind({
                                turn: block.turn!.id,
                                text: mainText,
                                attachments: block.attachments,
                              })
                            }
                          >
                            <History />
                          </button>
                        </Hint>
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
              const reviewTurn =
                thread?.workspaceId &&
                block.after?.commit &&
                block.turn &&
                beforeCommits.has(block.turn.id)
                  ? block.turn
                  : undefined;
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
                    if (
                      item.category === "fileChange" &&
                      reviewTurn &&
                      thread
                    ) {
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
              if (block.error) {
                return (
                  <NativeChatNoticeRow
                    tone="error"
                    messageId={block.id}
                    text={block.error}
                  />
                );
              }
              const doneCount = block.steps.filter(
                (s) => s.status === "completed",
              ).length;
              return (
                <NativeChatCardFrame
                  heading={
                    block.steps.length
                      ? msg("Tasks {{v0}}/{{v1}}", {
                          v0: doneCount,
                          v1: block.steps.length,
                        })
                      : msg("Plan")
                  }
                  title={
                    block.title !== "Plan" && block.title !== "Tasks"
                      ? block.title
                      : undefined
                  }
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
                  title={msg("Handed off from {{v0}} to {{v1}}", {
                    v0: block.from,
                    v1: block.to,
                  })}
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
                notice.canContinue &&
                !readOnly &&
                !running &&
                block.latestTurn &&
                Boolean(onContinue);
              return (
                <NativeChatNoticeRow
                  tone="error"
                  messageId={block.id}
                  text={notice.text}
                  detail={notice.detail}
                  resolved={resolved}
                  action={
                    offerContinue ? (
                      <ActionButton
                        type="button"
                        size="xs"
                        onClick={onContinue}
                      >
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

            const ts = formatMessageTimestamp(
              block.createdAt,
              now,
              block.turn?.endedAt || block.turn?.startedAt,
            );
            const response = () =>
              useThreadsStore.getState().itemsById[block.id]
                ?.payload as MessagePayload;
            const responseText = () => {
              const payload = response();
              const parts = [
                ...(block.earlier ?? []),
                messageText(block.prefix, teamReportText(payload?.text || "", teamWorker)),
              ];
              return parts
                .filter(Boolean)
                .map((part) => providerMarkdown(part).text)
                .join("\n\n");
            };
            const hasText = !!block.earlier || !!response()?.text;
            const isLatestResponse = block.latestTurn && block.historyAction;
            return (
              <div
                key={idx}
                data-native-chat-message-author="agent"
                data-native-chat-message-id={block.id}
                className="group relative max-w-full select-text text-sm leading-relaxed text-chat-foreground"
              >
                {block.attachments?.map((file, i) => {
                  const image = responseImage(block.id, i, file);
                  return image && <ChatThumbnail key={i} image={image} />;
                })}
                <StreamText id={block.id} prefix={block.prefix} worker={teamWorker} />
                {(!block.turn || block.historyAction) &&
                  !(running && block.latestTurn) && (
                    <div
                      className="native-chat-row-actions"
                      data-latest={isLatestResponse || undefined}
                    >
                      {hasText && (
                        <CopyButton timestamp={ts} text={responseText} />
                      )}
                      {hasText && !readOnly && onReply && (
                        <ReplyButton
                          onClick={() =>
                            onReply({
                              id: block.id,
                              author: "agent",
                              agentLabel: response()?.providerName,
                              text: responseText(),
                            })
                          }
                        />
                      )}
                      {!running &&
                        historyActions &&
                        block.historyAction &&
                        block.turn && (
                          <Hint label={msg("Fork from this response")}>
                            <button
                              type="button"
                              aria-label={msg("Fork from this response")}
                              onClick={() =>
                                void onHistory(block.turn!.id, true)
                              }
                            >
                              <GitFork />
                            </button>
                          </Hint>
                        )}
                      <Hint label={msg("Scroll this message to top")}>
                        <button
                          type="button"
                          data-native-chat-scroll-to-top=""
                          aria-label={msg("Scroll this message to top")}
                          onClick={scrollToTop}
                        >
                          <ArrowUp />
                        </button>
                      </Hint>
                      {ts && (
                        <Hint label={block.durationLabel}>
                          <span className="whitespace-nowrap text-xs tabular-nums">
                            {ts}
                          </span>
                        </Hint>
                      )}
                    </div>
                  )}
              </div>
            );
          }}
        >
          {showActivity && !activeTools && (
            <div>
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
      </ChatGallery>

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
          <div className="modal-body">
            {msg(
              "Later messages will be removed from this chat. Your files will keep their current contents.",
            )}
          </div>
          <div className="modal-foot">
            <button
              className="btn"
              disabled={pending}
              onClick={() => setRewind(null)}
            >
              {msg("Cancel")}
            </button>
            <button
              className="btn primary"
              disabled={pending}
              onClick={async () => {
                setPending(true);
                try {
                  await onHistory(
                    rewind.turn,
                    false,
                    rewind.text,
                    rewind.attachments,
                  );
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
