import { ArrowRight, ExternalLink } from "lucide-react";
import { cn } from "@/lib/utils";
import { msg } from "../../shared/i18n/use-translate";
import { Button } from "../../shared/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../shared/ui/tooltip";
import { RailPageScroll } from "../rail-page/RailPage";
import { formatRelativeDate } from "./jira/helpers";
import type { Task } from "./data";

const GITLAB_GRID_CLASS = "w-fit min-w-full grid-cols-[80px_minmax(0,3fr)_120px_110px_64px]";

export function GitLabTaskList({
  rows,
  loading,
  error,
  hasSources,
  onOpenItem,
  onStartWorkspace,
  onOpenExternal,
}: {
  rows: readonly Task[];
  loading: boolean;
  error: unknown;
  hasSources: boolean;
  onOpenItem: (item: Task) => void;
  onStartWorkspace: (item: Task) => void;
  onOpenExternal: (url: string) => void;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
      <div
        className={cn(
          "flex-none grid gap-3 border-b border-border/50 rail-page-row-gutter py-2 text-[10px] font-medium uppercase tracking-[0.16em] text-muted-foreground",
          GITLAB_GRID_CLASS,
        )}
      >
        <span>{msg("ID")}</span>
        <span>{msg("Title")}</span>
        <span>{msg("Type / State")}</span>
        <span>{msg("Updated")}</span>
        <span />
      </div>
      <RailPageScroll className="min-h-0 flex-1 overflow-y-auto scrollbar-sleek">
        {error ? (
          <div
            role="alert"
            className="border-b border-border px-(--rail-page-gutter) py-4 text-sm text-destructive"
          >
            {String(error)}
          </div>
        ) : null}

        {loading && rows.length === 0 ? (
          <div className="divide-y divide-border/50">
            {Array.from({ length: 12 }).map((_, i) => (
              <div
                key={i}
                className={cn("grid gap-3 rail-page-row-gutter py-2.5", GITLAB_GRID_CLASS)}
              >
                <div className="h-4 w-16 animate-pulse rounded bg-muted/70" />
                <div>
                  <div className="h-4 w-3/5 animate-pulse rounded bg-muted/70" />
                </div>
                <div className="h-3 w-20 animate-pulse rounded bg-muted/60" />
                <div className="h-3 w-20 animate-pulse rounded bg-muted/60" />
                <div />
              </div>
            ))}
          </div>
        ) : null}

        {!loading && rows.length === 0 && !error ? (
          <div className="px-4 py-12 text-center">
            <p className="text-base font-medium text-foreground">
              {hasSources ? msg("No matching tasks") : msg("No task sources connected")}
            </p>
            <p className="mt-2 text-sm text-muted-foreground">
              {hasSources
                ? msg("Try adjusting your search or filters.")
                : msg("Connect a task source in Settings or add a hosted repository.")}
            </p>
          </div>
        ) : null}

        {rows.length > 0 ? (
          <div className="divide-y divide-border/50">
            {rows.map((item) => (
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
                  <div className="truncate text-[13px] font-medium text-foreground">
                    {item.title}
                  </div>
                  {(item.labels ?? []).length > 0 ? (
                    <div className="mt-0.5 flex flex-wrap items-center gap-1">
                      {(item.labels ?? []).slice(0, 3).map((lbl) => (
                        <span
                          key={lbl}
                          className="rounded-full border border-border/40 bg-muted/30 px-1.5 py-0 text-[10px] text-muted-foreground"
                        >
                          {lbl}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>
                <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <span>{item.kind}</span>
                  <span className="rounded-full border border-border/60 bg-muted/40 px-1.5 py-0 text-[10px]">
                    {item.state}
                  </span>
                </span>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="truncate text-[11px] text-muted-foreground">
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
            ))}
          </div>
        ) : null}
      </RailPageScroll>
    </div>
  );
}
