import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Clock, Flag, LoaderCircle, MessageSquare } from "lucide-react";
import type { Thread } from "../../../entities/session/model/types";
import { msg } from "../../../shared/i18n/use-translate";
import { Button } from "../../../shared/ui/button";
import { SidebarStatus, topChatState } from "../../../widgets/sidebar/ui/SidebarStatus";
import { jiraApi } from "./api";
import { daysSince, groupIssuesByLane } from "./helpers";
import { sameIssue, type JiraIssueTarget } from "./issue-data";
import { EpicChip, IssueTypeIcon, Person, PriorityIcon } from "./JiraBits";
import type { JiraMove } from "./JiraMove";
import type { JiraBoardColumn, JiraBoardConfig, JiraIssue, JiraTransition } from "./types";

export type JiraIssueActions = {
  select: (issue: JiraIssue) => void;
  open: (issue: JiraIssueTarget) => void;
  chat: (issue: JiraIssue) => void;
  log: (issue: Pick<JiraIssue, "key" | "title" | "siteId">) => void;
};

type Drag = { issue: JiraIssue; lane: string; column: number; transitions?: JiraTransition[] };

export function ChatBadge({ chats }: { chats: readonly Thread[] }) {
  const state = topChatState(chats);
  return (
    <span className="flex shrink-0 items-center gap-1.5">
      {state !== "idle" ? <SidebarStatus state={state} /> : <MessageSquare className="size-3" />}
      {msg("{{count}} chats", { count: chats.length, defaultValue_one: "{{count}} chat" })}
    </span>
  );
}

function Card({ issue, current, busy, chats, actions, ...drag }: {
  issue: JiraIssue;
  current: boolean;
  busy: boolean;
  chats: readonly Thread[];
  actions: JiraIssueActions;
} & Pick<React.ComponentProps<"article">, "draggable" | "onDragStart" | "onDragEnd" | "onPointerDown"> & { "data-before"?: boolean }) {
  const [showActions, setShowActions] = useState(false);
  const days = daysSince(issue.statusSince);
  return (
    <article
      {...drag}
      className="jira-card group"
      tabIndex={0}
      data-issue={issue.key}
      data-done={issue.status.categoryKey === "done" || undefined}
      data-flagged={issue.flagged || undefined}
      aria-label={issue.key + ": " + issue.title}
      aria-current={current || undefined}
      aria-busy={busy || undefined}
      data-busy={busy || undefined}
      onPointerEnter={() => setShowActions(true)}
      onFocus={() => setShowActions(true)}
      onClick={() => actions.select(issue)}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
        event.preventDefault();
        actions.select(issue);
      }}
    >
      <span className="jira-card-title">{issue.title}</span>
      {issue.epic && <EpicChip epic={issue.epic} />}
      {issue.labels.length > 0 && (
        <span className="jira-card-labels">
          {issue.labels.slice(0, 3).map((label) => <span className="jira-label" key={label}>{label}</span>)}
          {issue.labels.length > 3 && <small>+{issue.labels.length - 3}</small>}
        </span>
      )}
      {!!issue.fixVersions?.length && <span className="jira-card-meta">{issue.fixVersions.join(", ")}</span>}
      <span className="jira-card-foot">
        <IssueTypeIcon name={issue.issueType.name} subtask={issue.issueType.subtask} />
        <button
          type="button"
          className="jira-key"
          aria-label={msg("Open {{key}}", { key: issue.key })}
          onClick={(event) => {
            event.stopPropagation();
            actions.open(issue);
          }}
        >
          {issue.key}
        </button>
        <span className="flex-1" />
        {issue.storyPoints != null && <span className="jira-points"><span className="sr-only">{msg("Story points")} </span>{issue.storyPoints}</span>}
        <PriorityIcon name={issue.priority?.name} />
        {issue.flagged && <Flag className="size-3 text-destructive" role="img" aria-label={msg("Blocked")} />}
        {issue.assignee && <Person user={issue.assignee} siteId={issue.siteId} compact />}
      </span>
      <span className="jira-card-activity">
        {busy ? <LoaderCircle className="size-3.5 animate-spin" role="img" aria-label={msg("Saving…")} /> : chats.length > 0 ? <ChatBadge chats={chats} /> : days > 0 && (
          <span className="jira-age" role="img" aria-label={msg("{{count}} days in this status", { count: days, defaultValue_one: "{{count}} day in this status" })}>
            {Array.from({ length: Math.min(days, 12) }, (_, index) => <i key={index} />)}
          </span>
        )}
      </span>
      {showActions && (
        <span className="jira-card-actions" onClick={(event) => event.stopPropagation()}>
          <Button variant="ghost-muted" size="icon-xs" aria-label={msg("Start chat")} onClick={() => actions.chat(issue)}><MessageSquare /></Button>
          <Button variant="ghost-muted" size="icon-xs" aria-label={msg("Log time")} onClick={() => actions.log(issue)}><Clock /></Button>
        </span>
      )}
    </article>
  );
}

export function JiraBoard({
  issues, columns, config, totals, laneByKey, selected, movable, move, chatsFor, actions,
}: {
  issues: readonly JiraIssue[];
  columns: readonly JiraBoardColumn[];
  config?: JiraBoardConfig;
  totals?: readonly number[];
  laneByKey?: Record<string, string>;
  selected?: JiraIssueTarget | null;
  movable: boolean;
  move: JiraMove;
  chatsFor: (issue: JiraIssueTarget) => Thread[];
  actions: JiraIssueActions;
}) {
  const client = useQueryClient();
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [drag, setDrag] = useState<Drag>();
  const [over, setOver] = useState("");
  const [before, setBefore] = useState("");
  const dragId = useRef(0);
  const root = useRef<HTMLDivElement>(null);
  const selectedKey = selected?.key;
  useEffect(() => {
    if (!selectedKey) return;
    root.current?.querySelector(`[data-issue="${CSS.escape(selectedKey)}"]`)?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [selectedKey]);
  const lanes = useMemo(() => groupIssuesByLane(issues, config, laneByKey), [issues, config, laneByKey]);
  const columnOf = useMemo(() => {
    const map = new Map<string, number>();
    columns.forEach((column, index) => column.statusIds.forEach((id) => map.set(id, index)));
    return map;
  }, [columns]);
  const counts = columns.map((_, index) => issues.filter((issue) => columnOf.get(issue.status.id) === index).length);
  const named = lanes.length > 1 || !!lanes[0]?.id;

  const transitions = (issue: JiraIssue) =>
    client.fetchQuery({
      queryKey: ["jira-transitions", issue.siteId ?? "", issue.key],
      staleTime: 15_000,
      queryFn: ({ signal }) => jiraApi.listTransitions(issue.key, issue.siteId, signal),
    });

  function begin(issue: JiraIssue, lane: string, column: number) {
    const current = ++dragId.current;
    setTimeout(() => {
      if (dragId.current !== current) return;
      setDrag({ issue, lane, column });
      transitions(issue)
        .then((list) => setDrag((value) => (dragId.current === current && value ? { ...value, transitions: list } : value)))
        .catch(() => undefined);
    });
  }
  function end() {
    dragId.current++;
    setDrag(undefined);
    setOver("");
    setBefore("");
  }

  return (
    <div ref={root} className="jira-board scrollbar-sleek scrollbar-sleek-persistent">
      <div className="jira-board-grid" style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(208px, 1fr))`, minWidth: columns.length * 218 - 10 }}>
        {columns.map((column, index) => (
          <div key={index} className="jira-column-head">
            <span className="truncate">{column.name}</span>
            <small>{totals ? msg("{{shown}} of {{total}}", { shown: counts[index], total: totals[index] }) : counts[index]}</small>
          </div>
        ))}
        {lanes.map((lane) => {
          const open = !closed.has(lane.id);
          return [
            named && (
              <button
                key={"lane:" + lane.id}
                type="button"
                className="jira-lane"
                aria-expanded={open}
                onClick={() => setClosed((current) => {
                  const next = new Set(current);
                  if (!next.delete(lane.id)) next.add(lane.id);
                  return next;
                })}
              >
                <ChevronDown />
                {lane.name || msg("Other issues")}
                <small>{msg("{{count}} issues", { count: lane.issues.length, defaultValue_one: "{{count}} issue" })}</small>
              </button>
            ),
            ...(open ? columns : []).map((column, index) => {
              const rows = lane.issues.filter((issue) => columnOf.get(issue.status.id) === index);
              const inLane = drag?.lane === lane.id;
              const own = inLane && drag.column === index;
              const targets = inLane ? drag.transitions?.filter((item) => column.statusIds.includes(item.to.id) && item.to.id !== drag.issue.status.id) : undefined;
              const allowed = inLane && (own || targets?.length !== 0);
              const cell = lane.id + ":" + index;
              return (
                <section
                  key={cell}
                  className="jira-cell"
                  aria-label={[lane.name, column.name].filter(Boolean).join(" · ")}
                  data-disabled={(drag && !own && (!inLane || targets?.length === 0)) || undefined}
                  onDragEnter={(event) => { if (allowed) event.preventDefault(); }}
                  onDragOver={(event) => {
                    if (!drag || !allowed) return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = "move";
                    if (!own || !config?.rank) return;
                    const target = [...event.currentTarget.querySelectorAll<HTMLElement>(".jira-card")].find((card) =>
                      card.dataset.issue !== drag.issue.key && event.clientY < card.getBoundingClientRect().top + card.offsetHeight / 2);
                    setBefore(target?.dataset.issue ?? "");
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    if (!drag || !inLane) return;
                    if (own && !targets?.length) {
                      const last = rows.filter((issue) => issue.key !== drag.issue.key).at(-1)?.key;
                      if (config?.rank && (before || last)) void move.rank(drag.issue, config.rank, before || undefined, before ? undefined : last);
                    } else if (!own && !drag.transitions) void move.toStatuses(drag.issue, column.statusIds);
                    end();
                  }}
                >
                  {rows.map((issue) => (
                    <Card
                      key={(issue.siteId ?? "") + ":" + issue.key}
                      issue={issue}
                      current={!!selected && sameIssue(selected, issue)}
                      chats={chatsFor(issue)}
                      actions={actions}
                      busy={move.pending(issue)}
                      draggable={movable && !move.pending(issue)}
                      data-before={before === issue.key || undefined}
                      onPointerDown={() => { if (movable) void transitions(issue).catch(() => undefined); }}
                      onDragStart={(event) => {
                        event.dataTransfer.setData("text/plain", issue.key);
                        event.dataTransfer.effectAllowed = "move";
                        begin(issue, lane.id, index);
                      }}
                      onDragEnd={end}
                    />
                  ))}
                  {!!targets?.length && (
                    <div className="jira-zones" data-own={own || undefined}>
                      <div>
                        {targets.map((item) => (
                          <div
                            key={item.id}
                            className="jira-zone"
                            data-over={over === cell + item.id || undefined}
                            onDragEnter={() => setOver(cell + item.id)}
                            onDragOver={() => setOver(cell + item.id)}
                            onDragLeave={() => setOver("")}
                            onDrop={(event) => {
                              event.preventDefault();
                              event.stopPropagation();
                              void move.apply(drag!.issue, item);
                              end();
                            }}
                          >
                            {item.to.name}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </section>
              );
            }),
          ];
        })}
      </div>
    </div>
  );
}
