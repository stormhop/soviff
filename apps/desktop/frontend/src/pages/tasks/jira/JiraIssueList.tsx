import { useMemo } from "react";
import { ArrowDown, ArrowUp, Play } from "lucide-react";
import { Button } from "../../../shared/ui/button";
import { cn } from "@/lib/utils";
import { msg } from "../../../shared/i18n/use-translate";
import {
  formatJiraEstimate,
  formatRelativeDate,
  JIRA_LIST_COLUMNS,
  jiraListMinWidth,
  jiraStatusTone,
  type JiraListColumnId,
} from "./helpers";
import type { JiraIssue, JiraSortColumn, JiraSortDirection } from "./types";

interface JiraIssueListProps {
  issues: JiraIssue[];
  visibleColumns: ReadonlySet<JiraListColumnId>;
  sortColumn: JiraSortColumn;
  sortDirection: JiraSortDirection;
  onToggleSort: (column: JiraSortColumn) => void;
  onSelectIssue: (issue: JiraIssue) => void;
  onStartWorkspace: (issue: JiraIssue) => void;
  selectedKey?: string | null;
}

const SORTABLE_COLUMNS = new Set<JiraListColumnId>([
  "key",
  "title",
  "status",
  "priority",
  "assignee",
  "updated",
]);

function initials(name?: string): string {
  if (!name) return "?";
  const parts = name.trim().split(/\s+/);
  return (parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "");
}

export function JiraIssueList({
  issues,
  visibleColumns,
  sortColumn,
  sortDirection,
  onToggleSort,
  onSelectIssue,
  onStartWorkspace,
  selectedKey,
}: JiraIssueListProps) {
  const columns = useMemo(
    () => JIRA_LIST_COLUMNS.filter((c) => visibleColumns.has(c.id)),
    [visibleColumns],
  );

  const gridTemplateColumns = useMemo(
    () => [...columns.map((c) => c.width), "118px"].join(" "),
    [columns],
  );
  const minWidth = useMemo(() => jiraListMinWidth(columns), [columns]);

  return (
    <div className="min-h-0 flex-1 overflow-auto overscroll-x-none">
      <div style={{ minWidth }}>
        <div
          className="sticky top-0 z-10 grid items-center gap-3 border-b border-border bg-background/95 px-4 py-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground backdrop-blur"
          style={{ gridTemplateColumns }}
        >
          {columns.map((col) => {
            const sortable = SORTABLE_COLUMNS.has(col.id);
            const isSorted = sortColumn === col.id;
            if (!sortable) {
              return (
                <span key={col.id} className="truncate">
                  {msg(col.label)}
                </span>
              );
            }
            return (
              <button
                key={col.id}
                type="button"
                onClick={() => onToggleSort(col.id as JiraSortColumn)}
                className="inline-flex items-center gap-1 text-left uppercase transition-colors hover:text-foreground"
              >
                <span className="truncate">{msg(col.label)}</span>
                {isSorted &&
                  (sortDirection === "asc" ? (
                    <ArrowUp className="size-3 shrink-0" />
                  ) : (
                    <ArrowDown className="size-3 shrink-0" />
                  ))}
              </button>
            );
          })}
          <span className="text-right">{msg("Action")}</span>
        </div>

        <div className="divide-y divide-border/60">
          {issues.map((issue) => {
            const isSelected = selectedKey === issue.key;
            return (
              <div
                key={`${issue.siteId ?? ""}:${issue.key}`}
                onClick={() => onSelectIssue(issue)}
                style={{ gridTemplateColumns }}
                className={cn(
                  "group grid cursor-pointer items-center gap-3 px-4 py-2.5 text-xs transition-colors hover:bg-accent/50",
                  isSelected && "bg-accent/70",
                )}
              >
                {columns.map((col) => {
                  switch (col.id) {
                    case "key":
                      return (
                        <div key={col.id} className="flex items-center gap-1.5 truncate">
                          {issue.issueType.iconUrl ? (
                            <img
                              src={issue.issueType.iconUrl}
                              alt={issue.issueType.name}
                              className="size-3.5 shrink-0 rounded-xs"
                            />
                          ) : null}
                          <code className="truncate font-mono text-[11px] font-medium text-muted-foreground">
                            {issue.key}
                          </code>
                        </div>
                      );
                    case "title":
                      return (
                        <div key={col.id} className="min-w-0">
                          <div className="truncate font-medium text-foreground">
                            {issue.title}
                          </div>
                          {issue.labels.length > 0 && (
                            <div className="mt-0.5 flex flex-wrap items-center gap-1">
                              {issue.labels.slice(0, 4).map((lbl) => (
                                <span
                                  key={lbl}
                                  className="rounded-sm bg-muted px-1.5 py-0 text-[10px] text-muted-foreground"
                                >
                                  {lbl}
                                </span>
                              ))}
                              {issue.labels.length > 4 && (
                                <span className="text-[10px] text-muted-foreground">
                                  +{issue.labels.length - 4}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    case "status": {
                      const tone = jiraStatusTone(issue.status);
                      return (
                        <div key={col.id} className="flex min-w-0">
                          <span
                            className={cn(
                              "inline-flex max-w-full items-center rounded-full border px-2 py-0.5 text-[11px] font-medium",
                              tone.bg,
                              tone.text,
                              tone.border,
                            )}
                          >
                            <span className="truncate">{issue.status.name}</span>
                          </span>
                        </div>
                      );
                    }
                    case "priority":
                      return (
                        <div
                          key={col.id}
                          className="flex items-center gap-1.5 truncate text-muted-foreground"
                        >
                          {issue.priority?.iconUrl ? (
                            <img
                              src={issue.priority.iconUrl}
                              alt={issue.priority.name}
                              className="size-3.5 shrink-0"
                            />
                          ) : null}
                          <span className="truncate">{issue.priority?.name || "—"}</span>
                        </div>
                      );
                    case "assignee":
                      return (
                        <div key={col.id} className="flex items-center gap-1.5 truncate">
                          {issue.assignee ? (
                            <>
                              {issue.assignee.avatarUrl ? (
                                <img
                                  src={issue.assignee.avatarUrl}
                                  alt={issue.assignee.displayName}
                                  className="size-4 shrink-0 rounded-full object-cover"
                                />
                              ) : (
                                <span className="inline-flex size-4 shrink-0 items-center justify-center rounded-full bg-muted text-[9px] font-medium uppercase text-muted-foreground">
                                  {initials(issue.assignee.displayName)}
                                </span>
                              )}
                              <span className="truncate text-foreground/90">
                                {issue.assignee.displayName}
                              </span>
                            </>
                          ) : (
                            <span className="text-muted-foreground">{msg("Unassigned")}</span>
                          )}
                        </div>
                      );
                    case "parent":
                      return (
                        <div
                          key={col.id}
                          className="truncate font-mono text-[11px] text-muted-foreground"
                        >
                          {issue.parent ? issue.parent.key : "—"}
                        </div>
                      );
                    case "sprint":
                      return (
                        <div key={col.id} className="truncate text-muted-foreground">
                          {issue.sprint || "—"}
                        </div>
                      );
                    case "storyPoints":
                      return (
                        <div key={col.id} className="truncate font-mono text-muted-foreground">
                          {issue.storyPoints !== undefined ? issue.storyPoints : "—"}
                        </div>
                      );
                    case "originalEstimate":
                      return (
                        <div key={col.id} className="truncate text-muted-foreground">
                          {formatJiraEstimate(issue.originalEstimateSeconds)}
                        </div>
                      );
                    case "remainingEstimate":
                      return (
                        <div key={col.id} className="truncate text-muted-foreground">
                          {formatJiraEstimate(issue.remainingEstimateSeconds)}
                        </div>
                      );
                    case "updated":
                      return (
                        <time
                          key={col.id}
                          dateTime={issue.updatedAt}
                          className="truncate text-muted-foreground"
                        >
                          {formatRelativeDate(issue.updatedAt)}
                        </time>
                      );
                  }
                })}

                <div className="flex justify-end">
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-6 gap-1 px-2 text-[11px] opacity-85 transition-opacity group-hover:opacity-100"
                    onClick={(e) => {
                      e.stopPropagation();
                      onStartWorkspace(issue);
                    }}
                  >
                    <Play className="size-2.5" />
                    {msg("Start")}
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
