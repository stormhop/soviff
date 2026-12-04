import { providerDisplayName } from "../../../entities/provider/model/types";
import { WorkspaceDialog } from "../../../shared/ui/ActionDialog";
import { memo, Fragment, useMemo, useState } from "react";
import type {
  Approval, Attachment, Checkpoint, Turn,
  CommandPayload,
  ErrorPayload,
  FileChangePayload,
  HandoffPayload,
  Item,
  MCPToolPayload,
  MessagePayload,
  PlanPayload,
  ReadPayload,
  ReasoningPayload,
  SearchPayload,
  Thread,
  WebPayload,
} from "../../../entities/session/model/types";
import { Icon } from "../../../shared/ui/Icon";
import { NativeChatCardFrame } from "./NativeChatCardFrame";
import { NativeChatUserBubble } from "./NativeChatUserBubble";
import { NativeChatDividerRow } from "./NativeChatDividerRow";
import { Copy, Pencil, Undo2, GitFork } from "lucide-react";
import { Button } from "../../../shared/ui/WorkspaceControls";
import { AnimatedHeight } from "../../../shared/ui/AnimatedHeight";
import { useSmoothStream } from "../../../shared/lib/smooth-stream";
import { MarkdownContent } from "./MarkdownContent";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { NativeChatTranscriptViewport } from "./NativeChatTranscriptViewport";

import { openTurnChanges, NativeChatTurnRow } from "./NativeChatTurnRow";
import { DiffStat } from "../../../shared/ui/DiffStat";
import { useThreadsStore } from "../../../entities/session/model/threads-store";
import { useShallow } from "zustand/react/shallow";
import { formatActivityDuration,summarizeActivity } from "./lib/activity-summary";
import { isFailedTool, isTurnActivityLive } from "./lib/tool-activity";
import "./transcript.css";
import { NativeChatEmptyState } from "./NativeChatEmptyState";

type ToolDisplay = {
  id: string;
  status?: string;
  verb: string;
  arg: string;
  output: string;
  path?: string;
  exitCode?: number;
  kind: "edit" | "cmd" | "explore" | "other";
};

type TimelineBlock =
  | {kind:"status";id:string;text:string}
  | {kind:"subagent";id:string;text:string;summary:string}
  | { kind:"history"; id:string; text:string }
  | { kind: "approval"; approval: Approval }
  | { kind: "turn"; id: string; prompt?: string; response?: string }
  | { kind: "user"; id: string; text: string; attachments?: Attachment[] }
  | { kind: "assistant"; id: string }
  | { kind: "thinking"; id: string }
  | { kind: "tools"; label: string; icon: "pencil" | "terminal" | "search"; items: ToolDisplay[] }
  | { kind: "tool-failure"; items: ToolDisplay[] }
  | { kind: "plan"; id: string; title: string; steps: Array<{ text: string; status: string }> }
  | { kind: "handoff"; id: string; from: string; to: string; summary: string }
  | { kind: "error"; id: string; text: string; turnId: string; code?: string; resetAt?:string };

type TimelineEntry = TimelineBlock & { historyAction?:boolean; turn?: Turn; after?: Checkpoint; activityGroupId?: string };
type ActivitySummaryEntry = { kind: "activity-summary"; id: string; summary: string; turn: Turn };
type RenderEntry = TimelineEntry | ActivitySummaryEntry;

function itemToTools(item: Item): ToolDisplay[] {
  const payload = (item.payload || {}) as Record<string, unknown>;
  switch (item.kind) {
    case "file_change": {
      const fc = payload as unknown as FileChangePayload;
      const changes = fc.changes || [];
      if (changes.length === 0) {
        return [{ id: item.id, verb: "Edit", arg: "workspace", output: "", kind: "edit" }];
      }
      return changes.map((ch, idx) => ({
        id: `${item.id}:${idx}`,
        verb: ch.kind === "add" ? "Write" : ch.kind === "delete" ? "Delete" : "Edit",
        arg: ch.path || ch.kind,
        output: ch.diff || "",
        path: ch.path || undefined,
        kind: "edit",
      }));
    }
    case "command": {
      const cmd = payload as unknown as CommandPayload;
      return [
        {
          id: item.id,
          verb: "Bash",
          arg: cmd.command || "",
          output: cmd.output || "",
          exitCode: cmd.exitCode,
          kind: "cmd",
        },
      ];
    }
    case "read": {
      const rd = payload as unknown as ReadPayload;
      return [
        {
          id: item.id,
          verb: "Read",
          arg: rd.path || "",
          output: rd.summary || "",
          path: rd.path || undefined,
          kind: "explore",
        },
      ];
    }
    case "search": {
      const sr = payload as unknown as SearchPayload;
      return [
        {
          id: item.id,
          verb: "Search",
          arg: [sr.query, sr.path].filter(Boolean).join(" "),
          output: sr.output || "",
          kind: "explore",
        },
      ];
    }
    case "mcp_tool": {
      const mcp = payload as unknown as MCPToolPayload;
      return [
        {
          id: item.id,
          verb: mcp.server || "MCP",
          arg: mcp.tool || "",
          output: mcp.output || mcp.input || "",
          kind: "other",
        },
      ];
    }
    case "web": {
      const web = payload as unknown as WebPayload;
      return [
        {
          id: item.id,
          verb: "Web",
          arg: web.url || web.query || "",
          output: web.output || "",
          kind: "explore",
        },
      ];
    }
    default:
      return [
        {
          id: item.id,
          verb: item.kind,
          arg: "",
          output: "",
          kind: "other",
        },
      ];
  }
}

function summarizeTools(items: ToolDisplay[]): {
  label: string;
  icon: "pencil" | "terminal" | "search";
} {
  const edits = items.filter((p) => p.kind === "edit");
  if (edits.length > 0) {
    const uniqueFiles = new Set(edits.map((e) => e.arg).filter(Boolean)).size;
    return {
      label:
        uniqueFiles === 1
          ? `Edited ${edits[0].arg.split("/").pop()}`
          : `Edited ${uniqueFiles || edits.length} files`,
      icon: "pencil",
    };
  }
  const cmds = items.filter((p) => p.kind === "cmd");
  if (cmds.length > 0 && cmds.length >= items.length / 2) {
    const firstCmd = cmds[0].arg.length > 42 ? `${cmds[0].arg.slice(0, 40)}…` : cmds[0].arg;
    return {
      label: cmds.length === 1 ? `Ran ${firstCmd}` : `Ran ${cmds.length} commands`,
      icon: "terminal",
    };
  }
  if (items.length === 1) {
    const single = items[0].arg;
    const short = single.length > 52 ? `${single.slice(0, 50)}…` : single;
    return { label: short || "Explored workspace", icon: "search" };
  }
  return { label: `Explored ${items.length} steps`, icon: "search" };
}

function buildBlocks(items: Item[], approvals: Approval[]): TimelineBlock[] {
  const blocks: TimelineBlock[] = [];
  const remaining = new Set(approvals.filter((a) => a.status !== "pending" && a.decision && a.decision !== "cancelled"));
  for (const it of items) {
    for (const approval of remaining) {
      if (approval.itemId === it.id) {
        blocks.push({ kind: "approval", approval });
        remaining.delete(approval);
      }
    }
    if(it.preview && it.kind!=="user_message" && it.kind!=="assistant_message"){blocks.push({kind:"history",id:it.id,text:it.kind.replaceAll("_"," ")});continue;}
    if (it.kind === "user_message") {
      const msg = (it.payload || {}) as MessagePayload;
      blocks.push({ kind: "user", id: it.id, text: msg.text || "", attachments: msg.attachments });
    } else if (it.kind === "assistant_message") {
      blocks.push({ kind: "assistant", id: it.id });
    } else if (it.kind === "reasoning") {
      blocks.push({ kind: "thinking", id: it.id });
    } else if (it.kind === "error") {
      const err = (it.payload || {}) as ErrorPayload;
      blocks.push({ kind: "error", id: it.id, turnId: it.turnId, text: err.message || "Run failed", code: err.code,resetAt:err.resetAt });
    } else if (it.kind === "subagent") {
      const call=it.payload as {Tool?:string;Prompt?:string;Result?:string;AgentsStates?:Record<string,{Status?:string;Message?:string}>};
      blocks.push({kind:"subagent",id:it.id,summary:call.Tool || "Subagent",text:[call.Prompt,call.Result,...Object.values(call.AgentsStates || {}).map(s=>[s.Status,s.Message].filter(Boolean).join(" · "))].filter(Boolean).join("\n\n")});
    } else if (it.kind === "plan") {
      const plan = (it.payload || {}) as PlanPayload;
      blocks.push({ kind: "plan", id: it.id, title: plan.title || "Plan", steps: plan.steps || [] });
    } else if (it.kind === "handoff") {
      const h = (it.payload || {}) as HandoffPayload;
      blocks.push({
        kind: "handoff", id: it.id,
        from: h.fromProvider ? providerDisplayName(h.fromProvider) : "previous provider",
        to: h.toProvider ? providerDisplayName(h.toProvider) : "new provider",
        summary: h.summary || "",
      });
    } else if (it.kind === "checkpoint" || it.kind === "approval") {
      continue;
    } else {
      const toolEntries = itemToTools(it).map((tool) => ({...tool, status: it.status}));
      const failures = toolEntries.filter(isFailedTool);
      const successes = toolEntries.filter((tool) => !isFailedTool(tool));
      if (failures.length) blocks.push({ kind: "tool-failure", items: failures });
      if (successes.length) {
        const prev = blocks[blocks.length - 1];
        if (prev && prev.kind === "tools") {
          prev.items.push(...successes);
          const s = summarizeTools(prev.items);
          prev.label = s.label;
          prev.icon = s.icon;
        } else {
          const s = summarizeTools(successes);
          blocks.push({
            kind: "tools",
            label: s.label,
            icon: s.icon,
            items: successes,
          });
        }
      }
    }
  }
  for (const approval of remaining) blocks.push({ kind: "approval", approval });
  return blocks;
}

const StreamText = memo(function StreamText({id, reasoning}: {id:string; reasoning?:boolean}) {
  const payload = useThreadsStore(s => s.itemsById[id]?.payload) as ReasoningPayload | undefined;
  const streaming = useThreadsStore(s => s.itemsById[id]?.status === "in_progress");
  const text = payload?.text || payload?.summary || "";
  const displayed = useSmoothStream(text, streaming);
  if (reasoning) return displayed;
  return <MarkdownContent text={displayed} />;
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
  onOpenFile: (path: string) => void;
  onRetry: (turnId: string) => void;
  agent?: string;
};

export const NativeChatMessageList = memo(function NativeChatMessageList({
  thread,
  readOnly = false,
  approvals = [], checkpoints, turns,
  running,
  loading, historyActions, onHistory, onEditPrompt,
  onOpenFile,

  onRetry,
  agent = "the agent",
}: NativeChatMessageListProps) {
  const autoContinue=useSettingsStore(s=>s.settings.chatAutoContinue);
  const structure = useThreadsStore(useShallow(s => (s.itemIdsByThread[thread?.id || ""] || []).map(id => {
    const item = s.itemsById[id];
    return !item.preview && item.status==="in_progress" && (item.kind==="assistant_message" || item.kind==="reasoning") ? id : item;
  })));
  const items = useMemo(() => structure.map(it => typeof it === "string" ? useThreadsStore.getState().itemsById[it] : it), [structure]);
  const [subagent,setSubagent]=useState<string | null>(null);
  const [rewind, setRewind] = useState<{turn:string;text:string} | null>(null);
  const [pending,setPending] = useState(false);
  const [searching,setSearching]=useState(false);
  const [folds, setFolds] = useState<Record<string, boolean>>({});
  const blocks = useMemo<RenderEntry[]>(() => {
    const ordered: RenderEntry[] = [];
    const byTurn = new Map<string, Item[]>();
    for (const item of items) {
      const group = byTurn.get(item.turnId) || [];
      group.push(item);
      byTurn.set(item.turnId, group);
    }
    for (const [i, turn] of turns.entries()) {
      if (turn.status === "reverted") { byTurn.delete(turn.id); continue; }
      const turnItems = byTurn.get(turn.id) || [];
      const after = checkpoints.find((cp) => cp.turnId === turn.id && cp.phase === "after");
      const firstPrompt=turnItems.find(it=>it.kind==="user_message")?.id;
      const lastResponse=turnItems.slice().reverse().find(it=>it.kind==="assistant_message")?.id;
      const turnBlocks = buildBlocks(turnItems, approvals.filter((a) => a.turnId === turn.id)).map(block => ({...block,turn,after,historyAction:"id" in block && (block.id===firstPrompt || block.id===lastResponse)}));
      const activityBlocks = turnBlocks.filter((block) => block.kind === "thinking" || block.kind === "tools");
      const hasInProgressItem = turnItems.some((item) => item.status === "in_progress");
      const liveActivity = isTurnActivityLive(turn.status, running, i === turns.length - 1, hasInProgressItem);
      if (activityBlocks.length && !liveActivity) {
        const commandCount = turnBlocks.reduce((count, block) => count + (block.kind === "tools" || block.kind === "tool-failure" ? block.items.filter((item) => item.kind === "cmd").length : 0), 0);
        const activityGroupId = `activity-${turn.id}`;
        let summaryInserted = false;
        for (const block of turnBlocks) {
          if (block.kind === "thinking" || block.kind === "tools") {
            if (!summaryInserted) {
              ordered.push({ kind: "activity-summary", id: activityGroupId, summary: summarizeActivity(turn.startedAt, turn.endedAt, commandCount), turn });
              summaryInserted = true;
            }
            ordered.push({ ...block, activityGroupId });
          } else {
            ordered.push(block);
          }
        }
      } else {
        ordered.push(...turnBlocks);
      }
      byTurn.delete(turn.id);
      if (turn.endedAt && turn.status !== "running" && turn.status !== "in_progress") ordered.push({ kind: "turn", id: "turn-" + turn.id, turn, after, prompt: firstPrompt, response: lastResponse });
    }
    for (const [id, group] of byTurn) ordered.push(...buildBlocks(group, approvals.filter((a) => a.turnId === id)));
    return ordered;
  }, [items, approvals, checkpoints, turns, running]);
  const pendingApprovals = useMemo(
    () => approvals.filter((a) => a.status === "pending"),
    [approvals],
  );
  function isFoldOpen(key: string, defaultOpen: boolean) {
    return key in folds ? folds[key] : defaultOpen;
  }

  function toggleFold(key: string, defaultOpen: boolean) {
    setFolds((prev) => ({ ...prev, [key]: !(key in prev ? prev[key] : defaultOpen) }));
  }

  const visible = useMemo(() => blocks.filter(b => searching || !("activityGroupId" in b && b.activityGroupId && !folds[b.activityGroupId])), [blocks, folds,searching]);
  const rows = useMemo(() => visible.map(b => {
    if (b.kind === "tools" || b.kind === "tool-failure") return {key: b.items[0].id, sources:b.items.map(it=>it.kind==="edit"?it.id.replace(/:\d+$/,""):it.id), kind:b.kind, text:b.items.map(it => it.arg + " " + it.output).join(" ")};
    if (b.kind === "approval") return {key:b.approval.id, kind:b.kind, text:b.approval.summary || b.approval.command || ""};
    const text = "text" in b ? b.text : "title" in b ? b.title : "summary" in b ? b.summary : (useThreadsStore.getState().itemsById[b.id]?.payload as MessagePayload)?.text || "";
    return {key:b.id, kind:b.kind, text,images:b.kind==="user"?b.attachments?.filter(a=>a.kind==="image").length:undefined};
  }), [visible]);
  if (loading && !items.length) return <NativeChatEmptyState kind="loading" agent={agent} />;
  if (!blocks.length && !running) return <NativeChatEmptyState kind={readOnly ? "history" : "empty"} agent={agent} />;

  return (
    <NativeChatTranscriptViewport onSearch={setSearching} threadId={thread?.id || ""} key={thread?.id} rows={rows} running={running} render={idx => {
          const block = visible[idx];
          if(block.kind==="subagent") return <button className="flex w-fit items-center gap-1 text-xs text-chat-foreground-faint hover:text-chat-foreground" onClick={()=>setSubagent(block.text)}>Subagent · {block.summary}</button>;
          if(block.kind==="status")return <NativeChatDividerRow label={block.text} />;
          if(block.kind==="history") return <div>{block.text}</div>;
          if (block.kind === "activity-summary") {
            const open = isFoldOpen(block.id, false);
            return <button key={block.id} type="button" className="flex w-fit items-center gap-1 text-xs text-chat-foreground-faint hover:text-chat-foreground" aria-expanded={open} onClick={() => toggleFold(block.id, false)}>
              <span>{block.summary}</span>
              <Icon name="chevRight" size={12} />
            </button>;
          }
          if (!searching && block.activityGroupId && !isFoldOpen(block.activityGroupId, false)) return null;
          const foldKey = rows[idx].key;
          if (block.kind === "approval") {
            const a = block.approval;
            const label = a.kind === "question" ? a.decision?.replace(/^answer:/, "") : a.decision === "deny" ? "Declined" : "Allowed";
            return <NativeChatCardFrame heading={label} title={a.summary}>{a.command || a.paths?.join(", ")}</NativeChatCardFrame>;
          }
          if (block.kind === "turn") return block.turn && <NativeChatTurnRow thread={thread} turn={block.turn} after={block.after}
            onFork={!running && historyActions && block.response ? () => void onHistory(block.turn!.id, true) : undefined}
            onRewind={!running && historyActions && block.prompt ? () => setRewind({turn:block.turn!.id,text:(useThreadsStore.getState().itemsById[block.prompt!]?.payload as MessagePayload)?.text || ""}) : undefined} />;
          if (block.kind === "user") {
            if (block.text.startsWith("[Hunklo mail · ")) {
              const [header, ...body] = block.text.split("\n");
              const [, kind, subject] = /^\[Hunklo mail · ([^\]]+)\] (.*)$/.exec(header) ?? [];
              return <details className="orch-card orch-envelope"><summary><span className="orch-mail-kind">{kind === "worker_done" ? "Worker report" : kind || "Mail"}</span> {subject}</summary><MarkdownContent text={body.join("\n")} /></details>;
            }
            const ctxSplit = block.text.split("\n\n--- Current review context ---\n");
            const mainText = ctxSplit[0];
            const ctxMatch = ctxSplit[1]?.match(/^File:\s*(.+)$/m);
            return (
              <div key={idx} data-native-chat-message-author="user" data-native-chat-message-id={block.id} className="group relative flex flex-col items-end gap-0.5">
                <NativeChatUserBubble className="select-text whitespace-pre-wrap">
                {(ctxSplit.length > 1 || Boolean(block.attachments?.length)) && (
                  <div className="flex flex-wrap gap-1">
                    {ctxSplit.length > 1 && (
                      <span className="attach-chip">
                        <Icon name="diff" size={12} />
                        {ctxMatch ? ctxMatch[1] : "Review context"}
                      </span>
                    )}
                    {block.attachments?.map((a, i) => (
                      <span className="attach-chip" key={i}>
                        <Icon name={a.kind === "diff" ? "diff" : a.kind === "review_comments" ? "message" : "file"} size={12} />
                        {a.path || a.label || a.kind}
                      </span>
                    ))}
                  </div>
                )}
                <span>{mainText.length > 700 && !searching && !folds[foldKey] ? mainText.slice(0,700) + "…" : mainText}</span>
                {mainText.length > 700 && <button onClick={()=>toggleFold(foldKey,false)}>{folds[foldKey] ? "Show less" : "Show full message"}</button>}
                </NativeChatUserBubble>
                <div className="native-chat-row-actions"><button aria-label="Copy" onClick={()=>void navigator.clipboard.writeText(mainText)}><Copy /></button>
                {!readOnly && <button aria-label="Edit & resend" onClick={()=>onEditPrompt(mainText)}><Pencil /></button>}
                {!running && historyActions && block.historyAction && block.turn && <button aria-label="Rewind to here" onClick={()=>setRewind({turn:block.turn!.id,text:mainText})}><Undo2 /></button>}</div>
              </div>
            );
          }

          if (block.kind === "thinking") {
            const open = searching || isFoldOpen(foldKey, false);
            return (
              <div key={idx} className="min-w-0">
                <button
                  type="button"
                  data-native-chat-disclosure className="group flex min-h-6 min-w-0 items-start gap-1.5 rounded-md py-0.5 text-left text-sm leading-relaxed text-chat-foreground-faint hover:text-chat-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  aria-expanded={open}
                  onClick={() => toggleFold(foldKey, false)}
                >
                  <Icon name="bulb" size={14} />
                  <span>Thinking</span>
                  <Icon name="chevRight" size={12} className="group-aria-expanded:rotate-90" />
                </button>
                <AnimatedHeight open={open}>
                  <div className="mt-1 flex min-w-0 flex-col gap-1 border-l border-border pl-3">
                    <div className="whitespace-pre-wrap text-xs text-chat-foreground-faint"><StreamText id={block.id} reasoning /></div>
                  </div>
                </AnimatedHeight>
              </div>
            );
          }

          if (block.kind === "tools") {
            const stats = new Map<string,{added?:number;deleted?:number}>(block.after?.files?.map(f => [f.path, f]));
            for(const item of block.items){
              if(item.kind!=="edit" || !item.path || stats.has(item.path) || !item.output)continue;
              const lines=item.output.split("\n");
              stats.set(item.path,{added:lines.filter(line=>line.startsWith("+")&&!line.startsWith("+++")).length,deleted:lines.filter(line=>line.startsWith("-")&&!line.startsWith("---")).length});
            }
            const hasEdits = block.icon === "pencil";
            const isLiveBlock = block.turn?.status === "running" || block.turn?.status === "in_progress" || (running && block.turn?.id === turns.at(-1)?.id);
            const open = searching || isFoldOpen(foldKey, false);
            let totalAdd = 0;
            let totalDel = 0;
            for (const path of new Set(block.items.map(it => it.path))) {
              const s = path ? stats.get(path) : undefined;
              if (s) {
                totalAdd += s.added || 0;
                totalDel += s.deleted || 0;
              }
            }
            return (
              <div key={idx} className="min-w-0">
                <button
                  type="button"
                  data-native-chat-disclosure className="group flex min-h-6 min-w-0 items-start gap-1.5 rounded-md py-0.5 text-left text-sm leading-relaxed text-chat-foreground-faint hover:text-chat-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  aria-expanded={open}
                  onClick={() => toggleFold(foldKey, false)}
                >
                  <Icon name={isLiveBlock ? "terminal" : block.icon} size={14} />
                  <span className={isLiveBlock ? "shimmer" : ""}>{block.label}</span>
                  {hasEdits && (totalAdd > 0 || totalDel > 0) && (
                    <DiffStat added={totalAdd} deleted={totalDel} />
                  )}
                  <Icon name="chevRight" size={12} className="group-aria-expanded:rotate-90" />
                </button>
                <AnimatedHeight open={open}>
                  <div className="mt-1 flex min-w-0 flex-col gap-1 border-l border-border pl-3">
                    {block.items.map((item) => {
                      const canReview=item.kind==="edit"&&!!block.turn&&["before","after"].every(phase=>checkpoints.some(cp=>cp.turnId===block.turn?.id&&cp.phase===phase&&cp.commit));
                      const isLiveItem = isLiveBlock && item.status === "in_progress";
                      const st = item.path ? stats.get(item.path) : undefined;
                      return (
                        <Fragment key={item.id}>
                          <button
                            type="button"
                            disabled={!item.path}
                            className={`flex min-w-0 items-baseline gap-2 text-left text-xs ${isLiveItem ? "shimmer" : ""}`}
                            onClick={() => {
                              if (canReview && block.turn && thread) openTurnChanges(thread,block.turn.id,item.path);
                              else if (item.path) onOpenFile(item.path);
                            }}
                          >
                            <span className="shrink-0 text-chat-foreground-faint">{item.verb}</span>
                            <span className="min-w-0 truncate font-mono">{item.arg}</span>
                            {st && ((st.added || 0) > 0 || (st.deleted || 0) > 0) && (
                              <DiffStat {...st} />
                            )}
                            {item.path && <span className="ml-auto shrink-0 text-chat-foreground-faint">{canReview?"Open diff":"Open file"}</span>}
                          </button>
                          {item.output && <details className="text-xs text-chat-foreground-faint"><summary>Output</summary><pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-chat-code-surface p-2">{item.output}</pre></details>}
                        </Fragment>
                      );
                    })}
                  </div>
                </AnimatedHeight>
              </div>
            );
          }

          if (block.kind === "tool-failure") {
            return <div role="alert">{block.items.map(item => <NativeChatCardFrame key={item.id} heading="Tool failed" title={item.verb + ": " + item.arg}>
              {item.exitCode !== undefined && <span>Exit code {item.exitCode}</span>}
              <pre className="whitespace-pre-wrap text-xs">{item.output}</pre>
            </NativeChatCardFrame>)}</div>;
          }
          if (block.kind === "plan") return <NativeChatCardFrame heading="Plan" title={block.title !== "Plan" ? block.title : undefined}>
            <ul className="space-y-1">{block.steps.map((step, i) => <li key={i} className="flex items-center gap-2">
              <span aria-label={step.status}>{step.status === "completed" ? "✓" : step.status === "in_progress" ? "◐" : "○"}</span>{step.text}
            </li>)}</ul>
          </NativeChatCardFrame>;
          if (block.kind === "handoff") return <NativeChatCardFrame heading="Hand off" title={`Handed off from ${block.from} to ${block.to}`}>
            <MarkdownContent text={block.summary} />
          </NativeChatCardFrame>;
          if (block.kind === "error") {
            const checkpointFailed = block.code === "checkpoint_failed";
            return <NativeChatCardFrame title={checkpointFailed ? "Checkpoint could not be saved" : "Run stopped with an error"}
              footer={!readOnly && !checkpointFailed && block.code !== "rewind_failed" && <Button size="sm" disabled={running} onClick={() => onRetry(block.turnId)}>Retry</Button>}>
              <p>{block.text}</p>
              {autoContinue && block.code==="usage_limit" && block.resetAt && Date.parse(block.resetAt)>Date.now() && <p>Hunklo will retry at {new Date(block.resetAt).toLocaleTimeString([], {hour:"2-digit",minute:"2-digit"})}</p>}
            </NativeChatCardFrame>;
          }

          return (
            <div key={idx} data-native-chat-message-author="agent" data-native-chat-message-id={block.id} className="group relative max-w-full select-text text-sm leading-relaxed text-chat-foreground">
              <StreamText id={block.id} />
              <div className="native-chat-row-actions"><button aria-label="Copy" onClick={()=>void navigator.clipboard.writeText((useThreadsStore.getState().itemsById[block.id]?.payload as MessagePayload)?.text || "")}><Copy /></button>
              {!running && historyActions && block.historyAction && block.turn && <button aria-label="Fork from this response" onClick={()=>void onHistory(block.turn!.id,true)}><GitFork /></button>}</div>
            </div>
          );
        }}>

        {running && pendingApprovals.length === 0 && (
          <div className="mt-2">
            <div data-native-chat-disclosure className="group flex min-h-6 min-w-0 items-start gap-1.5 rounded-md py-0.5 text-left text-sm leading-relaxed text-chat-foreground-faint hover:text-chat-foreground focus-visible:ring-2 focus-visible:ring-ring">
              <Icon name="bulb" size={14} />
              <span className="shimmer">Working…</span>
            </div>
          </div>
        )}

      {subagent!==null && <WorkspaceDialog label="Subagent" onDismiss={()=>setSubagent(null)}><div className="modal-body"><MarkdownContent text={subagent}/></div><div className="modal-foot"><button className="btn" onClick={()=>setSubagent(null)}>Back to main agent</button></div></WorkspaceDialog>}
      {rewind && <WorkspaceDialog label="Rewind to this prompt?" onDismiss={()=>{if(!pending)setRewind(null);}}>
        <div className="modal-head"><h2>Rewind to this prompt?</h2></div>
        <div className="modal-body">Later messages will be removed from this chat. Your files will keep their current contents.</div>
        <div className="modal-foot"><button className="btn" disabled={pending} onClick={()=>setRewind(null)}>Cancel</button><button className="btn primary" disabled={pending} onClick={async()=>{
          setPending(true);
          try { await onHistory(rewind.turn,false,rewind.text); setRewind(null); } finally {setPending(false);}
        }}>Rewind</button></div></WorkspaceDialog>}
    </NativeChatTranscriptViewport>
  );
});
