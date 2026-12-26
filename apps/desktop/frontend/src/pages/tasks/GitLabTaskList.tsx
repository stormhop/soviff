import { GitLabLabels, GitLabPeople, GitLabPerson } from "./gitlab/GitLabBits";
import { useState } from "react";
import { TaskRows } from "./TaskRows";
import { ArrowRight, ExternalLink } from "lucide-react";
import { cn } from "@/lib/utils";
import { msg } from "../../shared/i18n/use-translate";
import { Button } from "../../shared/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../shared/ui/tooltip";
import { RailPageScroll } from "../rail-page/RailPage";
import { formatRelativeDate } from "./jira/helpers";
import { issueStateLabel, type Task } from "./data";

const GITLAB_GRID_CLASS = "gitlab-issue-grid w-full grid-cols-[64px_minmax(0,1fr)_96px_80px_104px_64px]";

export function GitLabTaskList({
  rows,
  loading,
  stale,
  error,
  onOpenItem,
  onStartWorkspace,
  onOpenExternal,
}: {
  rows: readonly Task[];
  loading: boolean;
  stale: boolean;
  error?: string;
  onOpenItem: (item: Task) => void;
  onStartWorkspace: (item: Task) => void;
  onOpenExternal: (url: string) => void;
}) {
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background" data-stale={stale || undefined}>
      <RailPageScroll ref={setViewport} data-task-list-scroll="gitlab" className="min-h-0 flex-1 overflow-auto scrollbar-sleek">
        <div
          className={cn(
            "sticky top-0 z-10 bg-background grid gap-3 border-b border-border/50 rail-page-row-gutter py-2 text-3xs leading-tight font-medium uppercase tracking-[0.05em] text-muted-foreground",
            GITLAB_GRID_CLASS,
          )}
        >
          <span>{msg("ID")}</span>
          <span>{msg("Title")}</span>
          <span>{msg("Assignee")}</span>
          <span>{msg("Status")}</span>
          <span>{msg("Updated")}</span>
          <span />
        </div>
        {error ? (
          <div
            role="alert"
            className="border-b border-border px-(--rail-page-gutter) py-4 text-sm text-destructive"
          >
            {error}
          </div>
        ) : null}

        {loading && rows.length === 0 ? (
          <div className="loading-cue divide-y divide-border/50">
            {Array.from({ length: 12 }).map((_, i) => (
              <div key={i} className={cn("grid gap-3 rail-page-row-gutter py-2.5", GITLAB_GRID_CLASS)}>
                <div className="h-4 w-16 animate-pulse rounded bg-muted/70" />
                <div>
                  <div className="h-4 w-3/5 animate-pulse rounded bg-muted/70" />
                </div>
                <div className="size-6 animate-pulse rounded-full bg-muted/60" />
                <div className="h-3 max-w-full w-20 animate-pulse rounded bg-muted/60" />
                <div className="h-3 max-w-full w-20 animate-pulse rounded bg-muted/60" />
                <div />
              </div>
            ))}
          </div>
        ) : null}

        {rows.length > 0 ? (
          <TaskRows rows={rows} viewport={viewport} rowHeight={57} className="divide-border/50">
            {(item) => (
              <div
                key={`${item.projectId}:${item.kind}:${item.id}:${item.url}`}
                role="button"
                tabIndex={0}
                onClick={() => onOpenItem(item)}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return;
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onOpenItem(item);
                  }
                }}
                className={cn(
                  "grid min-h-11 cursor-pointer items-center gap-3 rail-page-row-gutter py-2 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                  GITLAB_GRID_CLASS,
                )}
              >
                <span className="truncate font-mono text-xs text-muted-foreground">{item.id}</span>
                <div className="min-w-0">
                  <div className="issue-title flex min-w-0 items-center gap-2 text-ui font-medium text-foreground">
                    <span className="truncate">{item.title}</span>
                    {item.repo && (
                      <span className="max-w-[45%] shrink-0 truncate text-2xs text-muted-foreground">
                        {item.repo}
                      </span>
                    )}
                  </div>
                  <div className="gl-subline flex items-center">
                    {item.author && <GitLabPerson user={item.author} item={item} />}
                    {item.author && <span className="truncate">@{item.author}</span>}
                    <GitLabLabels labels={item.labels} colors={item.labelColors} />
                  </div>
                </div>
                <GitLabPeople item={item} users={item.assignees} />
                <span className="w-fit rounded-full border border-border/60 bg-muted/40 px-1.5 py-0 text-3xs leading-tight">
                  {issueStateLabel(item.state)}
                </span>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="truncate text-2xs leading-tight text-muted-foreground">
                      {formatRelativeDate(item.updated)}
                    </span>
                  </TooltipTrigger>
                  <TooltipContent side="bottom" sideOffset={6}>
                    {new Date(item.updated).toLocaleString()}
                  </TooltipContent>
                </Tooltip>
                <div className="flex items-center justify-end gap-1">
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        onClick={(e) => {
                          e.stopPropagation();
                          onStartWorkspace(item);
                        }}
                        aria-label={msg("Start workspace")}
                      >
                        <ArrowRight className="size-3.5" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent side="bottom" sideOffset={6}>
                      {msg("Start workspace")}
                    </TooltipContent>
                  </Tooltip>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenExternal(item.url);
                        }}
                        aria-label={msg("Open in browser")}
                      >
                        <ExternalLink className="size-3.5" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent side="bottom" sideOffset={6}>
                      {msg("Open in browser")}
                    </TooltipContent>
                  </Tooltip>
                </div>
              </div>
            )}
          </TaskRows>
        ) : null}
      </RailPageScroll>
    </div>
  );
}
