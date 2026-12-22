import { useMemo, useRef, useState } from "react";
import { Play } from "lucide-react";
import { Button } from "../../../shared/ui/button";
import { msg } from "../../../shared/i18n/use-translate";
import { formatRelativeDate, groupIssuesForBoard } from "./helpers";
import type { JiraIssue, JiraProjectStatusOrder } from "./types";

import { JiraWorkspaceLinks, type JiraLinkedWorkspace } from "./JiraWorkspaceLinks";

interface JiraIssueBoardProps {
  issues: JiraIssue[];
  move: (issue: JiraIssue, statusIds: string[], before?: string, after?: string) => void;
  busy: boolean;
  statusOrder?: JiraProjectStatusOrder;
  onSelectIssue: (issue: JiraIssue) => void;
  onStartWorkspace: (issue: JiraIssue) => void;
  getIssueWorkspaces: (issue: JiraIssue) => readonly JiraLinkedWorkspace[];
  selectedIssue?: JiraIssue | null;
}

function initials(name?: string): string {
  if (!name) return "?";
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
}

export function JiraIssueBoard({
  issues,
  move,
  busy,
  statusOrder,
  onSelectIssue,
  onStartWorkspace,
  selectedIssue,
  getIssueWorkspaces,
}: JiraIssueBoardProps) {
  const drag = useRef<JiraIssue | null>(null);
  const [over, setOver] = useState("");
  const [before, setBefore] = useState("");
  function clear() {
    drag.current = null;
    setOver("");
    setBefore("");
  }
  const columns = useMemo(() => groupIssuesForBoard(issues, statusOrder), [issues, statusOrder]);

  return (
    <div className="scrollbar-sleek min-h-0 flex-1 overflow-x-auto overflow-y-hidden px-3.5 py-3 [scrollbar-gutter:auto]">
      <div className="jira-board">
        {columns.map((col) => {
          return (
            <section
              key={col.id}
              className="jira-column"
              data-over={over === col.id}
              onDragOver={(e) => {
                if (!drag.current) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                setOver(col.id);
                const target = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(".jira-card")).find(
                  (el) =>
                    el.dataset.issue !== drag.current?.key &&
                    e.clientY < el.getBoundingClientRect().top + el.offsetHeight / 2,
                );
                setBefore(target?.dataset.issue ?? "");
              }}
              onDrop={(e) => {
                e.preventDefault();
                const issue = drag.current;
                if (issue) {
                  const last = col.issues.filter((x) => x.key !== issue.key).at(-1);
                  move(issue, col.statusIds, before || undefined, before ? undefined : last?.key);
                }
                clear();
              }}
            >
              <header className="flex items-center gap-1.5 px-1 pt-0.5 pb-1">
                <span className="jira-status-mark" data-category={col.categoryKey} />
                <span className="truncate text-xs font-semibold">{col.name}</span>
                <span className="shrink-0 font-mono text-xs text-muted-foreground">{col.issues.length}</span>
              </header>

              <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto p-0.5">
                {col.issues.map((issue) => {
                  const isSelected =
                    selectedIssue?.key === issue.key && selectedIssue.siteId === issue.siteId;
                  const visibleLabels = issue.labels.slice(0, 2);
                  const extraLabels = issue.labels.length - visibleLabels.length;
                  return (
                    <article
                      key={`${issue.siteId ?? ""}:${issue.key}`}
                      draggable={!busy}
                      data-issue={issue.key}
                      data-before={before === issue.key}
                      onDragStart={(e) => {
                        drag.current = issue;
                        e.dataTransfer.setData("text/plain", issue.key);
                        e.dataTransfer.effectAllowed = "move";
                      }}
                      onDragEnd={clear}
                      tabIndex={0}
                      role="button"
                      aria-current={isSelected || undefined}
                      onKeyDown={(event) => {
                        if (
                          event.target === event.currentTarget &&
                          (event.key === "Enter" || event.key === " ")
                        ) {
                          event.preventDefault();
                          onSelectIssue(issue);
                        }
                      }}
                      onClick={() => onSelectIssue(issue)}
                      className="jira-card group"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1.5 text-2xs text-muted-foreground">
                          <code className="shrink-0 font-mono font-medium">{issue.key}</code>
                          {issue.priority?.name && (
                            <span className="truncate opacity-80">{issue.priority.name}</span>
                          )}
                        </div>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="size-5 p-0 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100"
                          aria-label={msg("Start workspace")}
                          onClick={(e) => {
                            e.stopPropagation();
                            onStartWorkspace(issue);
                          }}
                        >
                          <Play className="size-2.5" />
                        </Button>
                      </div>

                      <div className="line-clamp-2 text-ui font-medium leading-snug text-foreground">
                        {issue.title}
                      </div>

                      {issue.parent && (
                        <span className="truncate text-xs text-muted-foreground">
                          {issue.parent.key} · {issue.parent.title}
                        </span>
                      )}
                      <JiraWorkspaceLinks workspaces={getIssueWorkspaces(issue)} />
                      {visibleLabels.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1">
                          {visibleLabels.map((lbl) => (
                            <span
                              key={lbl}
                              className="jira-label max-w-[140px] truncate rounded bg-secondary px-1.5 py-0.5 text-3xs text-muted-foreground"
                            >
                              {lbl}
                            </span>
                          ))}
                          {extraLabels > 0 && (
                            <span className="text-3xs text-muted-foreground">+{extraLabels}</span>
                          )}
                        </div>
                      )}

                      <div className="flex items-center justify-between gap-2 pt-0.5 text-2xs text-muted-foreground">
                        <div className="flex min-w-0 items-center gap-1.5">
                          {issue.assignee ? (
                            <>
                              {issue.assignee.avatarUrl ? (
                                <img
                                  src={issue.assignee.avatarUrl}
                                  alt={issue.assignee.displayName}
                                  className="size-4 shrink-0 rounded-full object-cover"
                                />
                              ) : (
                                <span className="inline-flex size-4 shrink-0 items-center justify-center rounded-full bg-muted text-4xs font-medium text-muted-foreground">
                                  {initials(issue.assignee.displayName)}
                                </span>
                              )}
                              <span className="truncate">{issue.assignee.displayName}</span>
                            </>
                          ) : (
                            <span className="truncate opacity-60">{msg("Unassigned")}</span>
                          )}
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5 text-2xs text-muted-foreground/80">
                          <span className="font-mono text-3xs">
                            {issue.storyPoints != null ? msg("{{count}} SP", { count: issue.storyPoints }) : issue.project.key}
                          </span>
                          <time dateTime={issue.updatedAt}>{formatRelativeDate(issue.updatedAt)}</time>
                        </div>
                      </div>
                    </article>
                  );
                })}
                {col.issues.length === 0 && (
                  <div className="py-6 text-center text-2xs text-muted-foreground/70">
                    {msg("No issues")}
                  </div>
                )}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
