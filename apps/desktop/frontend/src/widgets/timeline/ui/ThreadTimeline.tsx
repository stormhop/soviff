import { memo, Fragment, useLayoutEffect, useMemo, useRef, useState } from "react";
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
import { Kbd } from "../../../shared/ui/Kbd";
import { Button } from "../../../shared/ui/Primitives";

import { openTurnChanges, TurnSummary } from "./TurnSummary";
import { DiffStat } from "../../../shared/ui/DiffStat";
import { useThreadsStore } from "../../../entities/session/model/threads-store";
import { useShallow } from "zustand/react/shallow";

type ToolDisplay = {
  id: string;
  status?: string;
  verb: string;
  arg: string;
  output: string;
  path?: string;
  kind: "edit" | "cmd" | "explore" | "other";
};

type TimelineBlock =
  | { kind: "approval"; approval: Approval }
  | { kind: "checkpoint"; checkpoint: Checkpoint; before?: Checkpoint; index: number }
  | { kind: "user"; text: string; attachments?: Attachment[] }
  | { kind: "assistant"; id: string }
  | { kind: "thinking"; id: string }
  | { kind: "tools"; label: string; icon: "pencil" | "terminal" | "search"; items: ToolDisplay[] }
  | { kind: "plan"; title: string; steps: Array<{ text: string; status: string }> }
  | { kind: "handoff"; from: string; to: string; summary: string }
  | { kind: "error"; text: string; turnId: string; code?: string };

function renderMarkdown(text: string) {
  const parts = text.split(/(```[^\n]*\n[\s\S]*?\n```)/g);
  return parts.map((segment, idx) => {
    const codeMatch = segment.match(/^```([^\n]*)\n([\s\S]*?)\n```$/);
    if (codeMatch) {
      return (
        <pre key={idx}>
          <code>{codeMatch[2]}</code>
        </pre>
      );
    }
    const paragraphs = segment.split(/\n{2,}/).filter((p) => p.trim());
    return (
      <Fragment key={idx}>
        {paragraphs.map((para, pIdx) => {
          const lines = para.split("\n");
          const isList = lines.every((l) => /^\s*[-*]\s+/.test(l));
          if (isList) {
            return (
              <ul key={pIdx}>
                {lines.map((l, lIdx) => (
                  <li key={lIdx}>{renderInline(l.replace(/^\s*[-*]\s+/, ""))}</li>
                ))}
              </ul>
            );
          }
          return (
            <p key={pIdx}>
              {lines.map((line, lIdx) => (
                <Fragment key={lIdx}>
                  {lIdx > 0 && <br />}
                  {renderInline(line)}
                </Fragment>
              ))}
            </p>
          );
        })}
      </Fragment>
    );
  });
}

function renderInline(line: string) {
  const tokens = line.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return tokens.map((tok, i) => {
    if (tok.startsWith("`") && tok.endsWith("`")) {
      return (
        <code key={i} className="inline-code">
          {tok.slice(1, -1)}
        </code>
      );
    }
    if (tok.startsWith("**") && tok.endsWith("**")) {
      return <strong key={i}>{tok.slice(2, -2)}</strong>;
    }
    return <Fragment key={i}>{tok}</Fragment>;
  });
}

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
  const remaining = new Set(approvals.filter((a) => a.status === "pending" || (a.decision && a.decision !== "cancelled")));
  for (const it of items) {
    for (const approval of remaining) {
      if (approval.itemId === it.id) {
        blocks.push({ kind: "approval", approval });
        remaining.delete(approval);
      }
    }
    if (it.kind === "user_message") {
      const msg = (it.payload || {}) as MessagePayload;
      blocks.push({ kind: "user", text: msg.text || "", attachments: msg.attachments });
    } else if (it.kind === "assistant_message") {
      blocks.push({ kind: "assistant", id: it.id });
    } else if (it.kind === "reasoning") {
      blocks.push({ kind: "thinking", id: it.id });
    } else if (it.kind === "error") {
      const err = (it.payload || {}) as ErrorPayload;
      blocks.push({ kind: "error", turnId: it.turnId, text: err.message || "Run failed", code: err.code });
    } else if (it.kind === "plan") {
      const plan = (it.payload || {}) as PlanPayload;
      blocks.push({ kind: "plan", title: plan.title || "Plan", steps: plan.steps || [] });
    } else if (it.kind === "handoff") {
      const h = (it.payload || {}) as HandoffPayload;
      blocks.push({
        kind: "handoff",
        from: h.fromProvider || "previous provider",
        to: h.toProvider || "new provider",
        summary: h.summary || "",
      });
    } else if (it.kind === "checkpoint" || it.kind === "approval") {
      continue;
    } else {
      const toolEntries = itemToTools(it).map((tool) => ({...tool, status: it.status}));
      const prev = blocks[blocks.length - 1];
      if (prev && prev.kind === "tools") {
        prev.items.push(...toolEntries);
        const s = summarizeTools(prev.items);
        prev.label = s.label;
        prev.icon = s.icon;
      } else {
        const s = summarizeTools(toolEntries);
        blocks.push({
          kind: "tools",
          label: s.label,
          icon: s.icon,
          items: toolEntries,
        });
      }
    }
  }
  for (const approval of remaining) blocks.push({ kind: "approval", approval });
  return blocks;
}

function ApprovalCard({ app, respond }: { app: Approval; respond: ThreadTimelineProps["onRespondApproval"] }) {
  if (app.status !== "pending") {
    const automatic = Boolean(app.rule || app.autoDecision);
    const decision = app.decision === "deny" ? "Declined" : app.decision === "always" ? "Always allowed" : "Allowed";
    return (
      <div className="resolved">
        <Icon name={app.decision === "deny" ? "x" : "check"} size={12} />
        <span>{automatic ? `${decision} by rule ${app.rule?.pattern || app.rule?.tool || app.tool || ""}` : decision}</span>
        <span className="mono">{app.command || app.paths?.join(", ") || app.summary}</span>
      </div>
    );
  }
  return (
    <div className="card approval" role="region" tabIndex={-1} aria-label="Approval request">
      <div className="card-head">
        <Icon name="shield" size={14} />
        <span className="grow">
          Approval needed · {app.kind === "command" ? "Run command" : app.kind === "file_change" ? "Edit file" : "Permission"}
        </span>
      </div>
      {(app.command || (app.paths && app.paths.length > 0)) && (
        <div className="approval-cmd">
          {app.command || app.paths?.join("\n")}
        </div>
      )}
      {app.summary && <div className="approval-why">{app.summary}</div>}
      <div className="approval-actions">
        <Button
          variant="primary"
          size="sm"
          onClick={() => respond?.(app.id, "allow")}
        >
          Allow <Kbd keys={["enter"]} />
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => respond?.(app.id, "always")}
        >
          Always allow
        </Button>
        <span className="grow" />
        <Button
          variant="ghost"
          size="sm"
          onClick={() => respond?.(app.id, "deny")}
        >
          Deny <Kbd keys={["esc"]} />
        </Button>
      </div>
    </div>
  );
}

const StreamText = memo(function StreamText({id, reasoning}: {id:string; reasoning?:boolean}) {
  const payload = useThreadsStore(s => s.itemsById[id]?.payload) as ReasoningPayload | undefined;
  const text = payload?.text || payload?.summary || "";
  return reasoning ? text : renderMarkdown(text);
});

type ThreadTimelineProps = {
  repoName: string;
  branchName: string;
  worktreeBranch?: string;
  modelName: string;
  thread: Thread | null;
  approvals?: Approval[];
  checkpoints: Checkpoint[];
  canRollback:boolean;
  turns: Turn[];
  running: boolean;
  loading: boolean;
  onPickStarter: (prompt: string) => void;
  onOpenFile: (path: string) => void;
  onOpenInEditor?: () => void;
  onRespondApproval?: (id: string, decision: "allow" | "deny" | "always") => void;
  onRetry: (turnId: string) => void;
};

export const ThreadTimeline = memo(function ThreadTimeline({
  repoName,
  branchName,
  worktreeBranch,
  modelName,
  thread,
  approvals = [], checkpoints, turns, canRollback,
  running,
  loading,
  onPickStarter,
  onOpenFile,
  onOpenInEditor,
  onRespondApproval,
  onRetry,
}: ThreadTimelineProps) {
  const structure = useThreadsStore(useShallow(s => (s.itemIdsByThread[thread?.id || ""] || []).map(id => {
    const item = s.itemsById[id];
    return item.kind === "assistant_message" || item.kind === "reasoning" ? id : item;
  })));
  const items = useMemo(() => structure.map(it => typeof it === "string" ? useThreadsStore.getState().itemsById[it] : it), [structure]);
  const scroll = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  useLayoutEffect(() => { follow.current = true; }, [thread?.id]);
  useLayoutEffect(() => {
    if (follow.current && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [items, approvals, checkpoints, turns, loading]);
  useLayoutEffect(() => {
    const el = scroll.current;
    if (!el || !el.firstElementChild) return;
    const dock = el.parentElement?.querySelector(".composer-dock");
    const observer = new ResizeObserver(() => {
      if (dock) el.style.setProperty("--composer-height", dock.clientHeight + "px");
      if (follow.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(el.firstElementChild);
    if (dock) observer.observe(dock);
    return () => observer.disconnect();
  }, [thread?.id,loading,items.length > 0]);
  const [folds, setFolds] = useState<Record<string, boolean>>({});
  const blocks = useMemo(() => {
    const ordered: (TimelineBlock & {turn?:Turn; after?:Checkpoint; start?:Checkpoint})[] = [];
    const byTurn = new Map<string, Item[]>();
    for (const item of items) {
      const group = byTurn.get(item.turnId) || [];
      group.push(item);
      byTurn.set(item.turnId, group);
    }
    for (const [i, turn] of turns.entries()) {
      const before = checkpoints.find((cp) => cp.turnId === turn.id && cp.phase === "before");
      const after = checkpoints.find((cp) => cp.turnId === turn.id && cp.phase === "after");
      ordered.push(...buildBlocks(byTurn.get(turn.id) || [], approvals.filter((a) => a.turnId === turn.id)).map(block => ({...block,turn,after,start:before})));
      byTurn.delete(turn.id);
      if (after) ordered.push({ kind: "checkpoint", checkpoint: after, before, turn, index: i + 1 });
    }
    for (const [id, group] of byTurn) ordered.push(...buildBlocks(group, approvals.filter((a) => a.turnId === id)));
    return ordered;
  }, [items, approvals, checkpoints, turns]);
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

  if (loading && !items.length) {
    return (
      <div className="timeline scroll">
        <div className="timeline-inner" role="status" aria-label="Loading conversation">
          <div className="skel skel-bubble" />
          <div className="skel-row skel-thread-heading">
            <span className="skel skel-thread-icon" />
            <span className="skel skel-message-title" />
          </div>
          <div className="skel-stack">
            <span className="skel skel-message-line" />
            <span className="skel skel-line-medium" />
            <span className="skel skel-line-short" />
          </div>
        </div>
      </div>
    );
  }

  if (!blocks.length && !running) {
    return (
      <div className="timeline scroll">
        <div className="empty-thread empty-conversation">
          <h1>What should we work on{repoName ? ` in ${repoName}` : ""}?</h1>
          <div className="lead">
            Runs in{" "}
            {worktreeBranch ? (
              <>
                a new worktree <span className="inline-code">{worktreeBranch}</span>
              </>
            ) : (
              <>
                your checkout on <span className="inline-code">{branchName || "HEAD"}</span>
              </>
            )}{" "}
            with {modelName}. Open Review changes to inspect your working tree.
          </div>
          <div className="starters">
            <button
              type="button"
              className="starter"
              onClick={() =>
                onPickStarter("Run the test suite and fix whatever fails.")
              }
            >
              <b>Fix failing tests</b>
              Run the suite, fix, re-run until green
            </button>
            <button
              type="button"
              className="starter"
              onClick={() =>
                onPickStarter(
                  "Review my uncommitted changes for bugs, regressions, and missing tests. Report each finding with a file and line reference.",
                )
              }
            >
              <b>Review my changes</b>
              Comments land in the diff
            </button>
            <button
              type="button"
              className="starter"
              onClick={() =>
                onPickStarter(
                  "Explore this repository and explain its architecture, main entry points, and how to run its tests.",
                )
              }
            >
              <b>Explain code</b>
              Read-only walkthrough
            </button>
            <button
              type="button"
              className="starter"
              onClick={() =>
                onPickStarter("Write focused table-driven tests for the most recent changes.")
              }
            >
              <b>Write tests</b>
              Cover a file or package
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="timeline scroll" ref={scroll} onScroll={(e) => {
      const el = e.currentTarget;
      follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 32;
    }}>
      <div className="timeline-inner">
        {blocks.map((block, idx) => {
          const reverted = block.turn?.status === "reverted";
          const tone = reverted ? " reverted-turn" : "";
          const foldKey = `${thread?.id || "new"}:${idx}`;
          if (block.kind === "approval") return <ApprovalCard key={block.approval.id} app={block.approval} respond={onRespondApproval} />;
          if (block.kind === "checkpoint") return thread && block.turn && block.before && <TurnSummary key={block.checkpoint.id} thread={thread} before={block.before} after={block.checkpoint} turn={block.turn} turns={turns} checkpoints={checkpoints} canUndo={canRollback && !running} onOpenInEditor={onOpenInEditor} />;
          if (block.kind === "user") {
            const ctxSplit = block.text.split("\n\n--- Current review context ---\n");
            const mainText = ctxSplit[0];
            const ctxMatch = ctxSplit[1]?.match(/^File:\s*(.+)$/m);
            return (
              <div key={idx} className={`msg-user${tone}`}>
                {(ctxSplit.length > 1 || Boolean(block.attachments?.length)) && (
                  <div className="message-attachments">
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
                {mainText}
              </div>
            );
          }

          if (block.kind === "thinking") {
            const open = isFoldOpen(foldKey, false);
            return (
              <div key={idx} className={`fold ${open ? "open" : ""}${tone}`}>
                <button
                  type="button"
                  className="fold-head"
                  onClick={() => toggleFold(foldKey, false)}
                >
                  <Icon name="bulb" size={14} />
                  <span>Thinking</span>
                  <Icon name="chevRight" size={12} className="chev" />
                </button>
                <div className="fold-body">
                  <div className="thinking-text"><StreamText id={block.id} reasoning /></div>
                </div>
              </div>
            );
          }

          if (block.kind === "tools") {
            const stats = new Map(block.after?.files?.map(f => [f.path, f]));
            const hasEdits = block.icon === "pencil";
            const isLiveBlock = running && block.items.some((it) => it.status === "in_progress");
            const open = isFoldOpen(foldKey, hasEdits || isLiveBlock);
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
              <div key={idx} className={`fold ${open ? "open" : ""}${tone}`}>
                <button
                  type="button"
                  className="fold-head"
                  onClick={() => toggleFold(foldKey, hasEdits || isLiveBlock)}
                >
                  <Icon name={isLiveBlock ? "terminal" : block.icon} size={14} />
                  <span className={isLiveBlock ? "shimmer" : ""}>{block.label}</span>
                  {hasEdits && (totalAdd > 0 || totalDel > 0) && (
                    <DiffStat added={totalAdd} deleted={totalDel} />
                  )}
                  <Icon name="chevRight" size={12} className="chev" />
                </button>
                <div className="fold-body">
                  {block.items.map((item) => {
                    const isLiveItem = running && item.status === "in_progress";
                    const st = item.path ? stats.get(item.path) : undefined;
                    return (
                      <Fragment key={item.id}>
                        <button
                          type="button"
                          disabled={reverted || !item.path || !!(block.after && !block.after.commit)}
                          className={`tool-row ${isLiveItem ? "live" : ""}`}
                          onClick={() => {
                            if (item.path && block.start && block.after && thread) openTurnChanges(thread,block.start,block.after,item.path);
                            else if (item.path) onOpenFile(item.path);
                          }}
                        >
                          <span className="tool-name">{item.verb}</span>
                          <span className="tool-arg">{item.arg}</span>
                          {st && ((st.added || 0) > 0 || (st.deleted || 0) > 0) && (
                            <DiffStat {...st} />
                          )}
                          {item.path && !reverted && (!block.after || block.after.commit) && <span className="tool-open">View diff</span>}
                        </button>
                        {item.output && <div className="tool-output">{item.output}</div>}
                      </Fragment>
                    );
                  })}
                </div>
              </div>
            );
          }

          if (block.kind === "plan") {
            return (
              <div key={idx} className={`card${tone}`}>
                <div className="card-head">
                  <Icon name="listChecks" size={14} />
                  <span className="grow">{block.title}</span>
                </div>
                {block.steps.length > 0 && (
                  <ul className="plan-steps">
                    {block.steps.map((st, sIdx) => {
                      const isDone = st.status === "completed";
                      const isCur = st.status === "in_progress" || st.status === "inProgress";
                      const cls = isDone ? "d" : isCur ? "cur" : "";
                      return (
                        <li key={sIdx} className={cls}>
                          <span className="plan-box">
                            {isDone && <Icon name="check" size={12} />}
                          </span>
                          <span className="pt">{st.text}</span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            );
          }

          if (block.kind === "handoff") {
            return (
              <div key={idx} className={`card${tone}`}>
                <div className="card-head">
                  <Icon name="plug" size={14} />
                  <span className="grow">
                    Handed off from {block.from} to {block.to}
                  </span>
                </div>
                {block.summary && (
                  <div className="handoff-summary">
                    {block.summary}
                  </div>
                )}
              </div>
            );
          }

          if (block.kind === "error") {
            const checkpointFailed = block.code === "checkpoint_failed";
            return (
              <div key={idx} className={`card limit-card${tone}`}>
                <div className="card-head">
                  <Icon name="alert" size={14} />
                  <span className="grow">{checkpointFailed ? "Checkpoint could not be saved" : "Run stopped with an error"}</span>
                  {!checkpointFailed && !reverted && block.code !== "rewind_failed" && <Button size="sm" disabled={running} onClick={() => onRetry(block.turnId)}>Retry</Button>}
                </div>
                <p>{block.text}</p>
              </div>
            );
          }

          return (
            <div key={idx} className={`msg-assistant${tone}`}>
              <StreamText id={block.id} />
            </div>
          );
        })}

        {running && pendingApprovals.length === 0 && (
          <div className="fold">
            <div className="fold-head">
              <Icon name="bulb" size={14} />
              <span className="shimmer">Working…</span>
            </div>
          </div>
        )}

      </div>
    </div>
  );
});
