import { useMemo } from "react";
import { Play } from "lucide-react";
import { Button } from "../../../shared/ui/button";
import { cn } from "@/lib/utils";
import { msg } from "../../../shared/i18n/use-translate";
import { formatRelativeDate, groupIssuesForBoard, jiraStatusTone } from "./helpers";
import type { JiraIssue, JiraProjectStatusOrder } from "./types";

interface JiraIssueBoardProps {
  issues: JiraIssue[];
  statusOrder?: JiraProjectStatusOrder;
  onSelectIssue: (issue: JiraIssue) => void;
  onStartWorkspace: (issue: JiraIssue) => void;
  onRefresh: () => void;
  selectedKey?: string | null;
}

function initials(name?: string): string {
  if (!name) return "?";
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
}

export function JiraIssueBoard({
  issues,
  statusOrder,
  onSelectIssue,
  onStartWorkspace,
  selectedKey,
}: JiraIssueBoardProps) {
  const columns = useMemo(
    () => groupIssuesForBoard(issues, statusOrder),
    [issues, statusOrder],
  );

  return (
    <div className="scrollbar-sleek min-h-0 flex-1 overflow-x-auto overflow-y-hidden px-4 py-3 [scrollbar-gutter:auto]">
      <div className="flex h-full items-start gap-3">
        {columns.map((col) => {
          const tone = jiraStatusTone({
            id: col.id,
            name: col.name,
            categoryKey: col.categoryKey,
            categoryName: col.name,
          });
          return (
            <section
              key={col.id}
              className="flex max-h-full w-[285px] shrink-0 flex-col rounded-xl border border-border/50 bg-muted/20"
            >
              <header className="flex items-center justify-between gap-2 px-3 pt-2.5 pb-2">
                <span
                  className={cn(
                    "inline-flex max-w-[220px] items-center gap-1.5 truncate rounded-md border px-2 py-0.5 text-xs font-medium",
                    tone.bg,
                    tone.text,
                    tone.border,
                  )}
                >
                  <span className="truncate">{col.name}</span>
                </span>
                <span className="shrink-0 font-mono text-xs text-muted-foreground">
                  {col.issues.length}
                </span>
              </header>

              <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-2.5 pb-2.5">
                {col.issues.map((issue) => {
                  const isSelected = selectedKey === issue.key;
                  const visibleLabels = issue.labels.slice(0, 2);
                  const extraLabels = issue.labels.length - visibleLabels.length;
                  return (
                    <article
                      key={`${issue.siteId ?? ""}:${issue.key}`}
                      onClick={() => onSelectIssue(issue)}
                      className={cn(
                        "group flex cursor-pointer flex-col gap-2 rounded-lg border border-border/55 bg-background/80 p-3 text-xs transition-colors hover:border-border hover:bg-accent/35",
                        isSelected && "border-primary/60 bg-accent/50",
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
                          <code className="shrink-0 font-mono font-medium">
                            {issue.key}
                          </code>
                          {issue.priority?.name && (
                            <span className="truncate opacity-80">
                              {issue.priority.name}
                            </span>
                          )}
                        </div>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="size-5 p-0 opacity-0 transition-opacity group-hover:opacity-100"
                          aria-label={msg("Start workspace")}
                          onClick={(e) => {
                            e.stopPropagation();
                            onStartWorkspace(issue);
                          }}
                        >
                          <Play className="size-2.5" />
                        </Button>
                      </div>

                      <div className="line-clamp-2 text-[13px] font-medium leading-snug text-foreground">
                        {issue.title}
                      </div>

                      {visibleLabels.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1">
                          {visibleLabels.map((lbl) => (
                            <span
                              key={lbl}
                              className="max-w-[140px] truncate rounded-full border border-border/50 bg-muted/50 px-2 py-0.5 text-[10px] text-muted-foreground"
                            >
                              {lbl}
                            </span>
                          ))}
                          {extraLabels > 0 && (
                            <span className="text-[10px] text-muted-foreground">
                              +{extraLabels}
                            </span>
                          )}
                        </div>
                      )}

                      <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px] text-muted-foreground">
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
                                <span className="inline-flex size-4 shrink-0 items-center justify-center rounded-full bg-muted text-[9px] font-medium text-muted-foreground">
                                  {initials(issue.assignee.displayName)}
                                </span>
                              )}
                              <span className="truncate">
                                {issue.assignee.displayName}
                              </span>
                            </>
                          ) : (
                            <span className="truncate opacity-60">
                              {msg("Unassigned")}
                            </span>
                          )}
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground/80">
                          <span className="font-mono text-[10px]">
                            {issue.project.key}
                          </span>
                          <time dateTime={issue.updatedAt} title={issue.updatedAt}>
                            {formatRelativeDate(issue.updatedAt)}
                          </time>
                        </div>
                      </div>
                    </article>
                  );
                })}
                {col.issues.length === 0 && (
                  <div className="py-6 text-center text-[11px] text-muted-foreground/70">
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
