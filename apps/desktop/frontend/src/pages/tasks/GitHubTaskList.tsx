import {
  ArrowRight,
  CheckCircle2,
  CircleDot,
  Clock,
  EllipsisVertical,
  ExternalLink,
  FolderKanban,
  GitPullRequest,
  GitPullRequestDraft,
  Plus,
  XCircle,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { msg } from "../../shared/i18n/use-translate";
import { Button } from "../../shared/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../shared/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../shared/ui/tooltip";
import { RailPageScroll } from "../rail-page/RailPage";
import { formatRelativeDate } from "./jira/helpers";
import type { Task } from "./data";

export type AttachedWorkspaceInfo = {
  id: string;
  label: string;
};

const LIST_TABLE_SPAN_TRACKS_CLASS = "w-fit min-w-full";
const GITHUB_TASK_GRID_CLASS = `${LIST_TABLE_SPAN_TRACKS_CLASS} grid-cols-[72px_minmax(240px,1fr)_112px_100px_104px_122px]`;
const GITHUB_PR_TASK_GRID_CLASS = `${LIST_TABLE_SPAN_TRACKS_CLASS} grid-cols-[72px_minmax(280px,2fr)_132px_128px_132px_104px_158px]`;
const GITHUB_TASK_HEADER_SURFACE_CLASS =
  "[background:color-mix(in_srgb,var(--muted)_25%,var(--background))]";
const GITHUB_TASK_ROW_SURFACE_CLASS = "bg-background transition-colors";
const GITHUB_TASK_ROW_HOVER_SURFACE_CLASS = "group-hover/github-task-row:bg-accent";

const GITHUB_TASK_STICKY_ID_HEADER_CLASS = cn(
  "sticky left-(--rail-page-gutter) z-30 flex items-center before:absolute before:left-[calc(-1*var(--rail-page-gutter))] before:top-0 before:bottom-0 before:w-(--rail-page-gutter) before:bg-inherit",
  GITHUB_TASK_HEADER_SURFACE_CLASS,
);
const GITHUB_TASK_STICKY_TITLE_HEADER_CLASS = cn(
  "sticky left-[calc(var(--rail-page-gutter)+80px)] z-30 flex items-center border-r border-border/40 before:absolute before:-left-2 before:top-0 before:bottom-0 before:w-2 before:bg-inherit",
  GITHUB_TASK_HEADER_SURFACE_CLASS,
);
const GITHUB_TASK_STICKY_ID_CELL_CLASS = cn(
  "sticky left-(--rail-page-gutter) z-20 flex items-center before:absolute before:left-[calc(-1*var(--rail-page-gutter))] before:top-0 before:bottom-0 before:w-(--rail-page-gutter) before:bg-inherit",
  GITHUB_TASK_ROW_SURFACE_CLASS,
  GITHUB_TASK_ROW_HOVER_SURFACE_CLASS,
);
const GITHUB_TASK_STICKY_TITLE_CELL_CLASS = cn(
  "sticky left-[calc(var(--rail-page-gutter)+80px)] z-20 flex min-w-0 flex-col justify-center border-r border-border/40 pr-2 before:absolute before:-left-2 before:top-0 before:bottom-0 before:w-2 before:bg-inherit",
  GITHUB_TASK_ROW_SURFACE_CLASS,
  GITHUB_TASK_ROW_HOVER_SURFACE_CLASS,
);

function prIconTone(state: string): string {
  const normalized = state.toLowerCase();
  if (normalized === "draft") return "text-muted-foreground";
  if (normalized === "merged") return "text-purple-500 dark:text-purple-400";
  if (normalized === "closed") return "text-destructive";
  return "text-emerald-600 dark:text-emerald-400";
}

function statusBadgeClass(state: string): string {
  const normalized = state.toLowerCase();
  if (normalized === "merged") {
    return "border-purple-500/30 bg-purple-500/10 text-purple-700 dark:text-purple-200";
  }
  if (normalized === "closed") {
    return "border-destructive/30 bg-destructive/10 text-destructive";
  }
  if (normalized === "draft") {
    return "border-border/50 bg-muted/40 text-muted-foreground";
  }
  return "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-200";
}

function stateLabel(state: string): string {
  const normalized = state.toLowerCase();
  if (normalized === "open") return msg("Open");
  if (normalized === "closed") return msg("Closed");
  if (normalized === "merged") return msg("Merged");
  if (normalized === "draft") return msg("Draft");
  return state;
}

function PeopleChips({ people }: { people: readonly string[] | null | undefined }) {
  if (!people || people.length === 0) {
    return <span className="text-xs text-muted-foreground">—</span>;
  }
  const shown = people.slice(0, 2);
  const rest = people.length - shown.length;
  return (
    <div className="flex min-w-0 items-center gap-1">
      {shown.map((login) => (
        <Tooltip key={login}>
          <TooltipTrigger asChild>
            <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full border border-border/60 bg-muted/60 text-[10px] font-medium uppercase text-foreground">
              {login.slice(0, 2)}
            </span>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={6}>
            {login}
          </TooltipContent>
        </Tooltip>
      ))}
      {rest > 0 ? (
        <span className="text-[11px] text-muted-foreground">+{rest}</span>
      ) : null}
    </div>
  );
}

function ChecksBadge({ checks }: { checks?: string }) {
  const normalized = (checks ?? "").toLowerCase();
  if (!normalized) {
    return <span className="text-xs text-muted-foreground">—</span>;
  }
  if (normalized === "success" || normalized === "passed") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-200">
        <CheckCircle2 className="size-3 shrink-0" />
        <span className="truncate">{msg("Passing")}</span>
      </span>
    );
  }
  if (normalized === "failure" || normalized === "error" || normalized === "failed") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-destructive/30 bg-destructive/10 px-2 py-0.5 text-[11px] font-medium text-destructive">
        <XCircle className="size-3 shrink-0" />
        <span className="truncate">{msg("Failing")}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-200">
      <Clock className="size-3 shrink-0" />
      <span className="truncate">{msg("Pending")}</span>
    </span>
  );
}

export function GitHubTaskList({
  rows,
  mode,
  loading,
  error,
  hasSources,
  multiRepo,
  repoNameById,
  getAttachedWorkspace,
  onOpenItem,
  onOpenWorkspace,
  onStartWorkspace,
  onOpenExternal,
}: {
  rows: readonly Task[];
  mode: "issues" | "prs";
  loading: boolean;
  error: unknown;
  hasSources: boolean;
  multiRepo: boolean;
  repoNameById: Readonly<Record<string, string>>;
  getAttachedWorkspace: (item: Task) => AttachedWorkspaceInfo | null;
  onOpenItem: (item: Task) => void;
  onOpenWorkspace: (workspaceId: string) => void;
  onStartWorkspace: (item: Task) => void;
  onOpenExternal: (url: string) => void;
}) {
  const showPRColumns = mode === "prs";
  const gridClass = showPRColumns ? GITHUB_PR_TASK_GRID_CLASS : GITHUB_TASK_GRID_CLASS;

  return (
    <div className="@container flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background">
      <RailPageScroll
        containerGutter
        data-task-list-scroll="github"
        className="min-h-0 flex-1 overflow-auto scrollbar-sleek scrollbar-sleek-lg"
      >
        <div
          className={cn(
            "sticky top-0 z-40 grid h-8 gap-3 border-b border-border/50 rail-page-row-gutter text-[11px] font-semibold uppercase tracking-[0.05em] text-muted-foreground [&>span]:flex [&>span]:min-w-0 [&>span]:items-center [&>span]:truncate",
            GITHUB_TASK_HEADER_SURFACE_CLASS,
            gridClass,
          )}
        >
          <span className={GITHUB_TASK_STICKY_ID_HEADER_CLASS}>{msg("ID")}</span>
          <span className={GITHUB_TASK_STICKY_TITLE_HEADER_CLASS}>{msg("Title / Context")}</span>
          {!showPRColumns ? <span>{msg("Assignees")}</span> : null}
          {showPRColumns ? (
            <>
              <span>{msg("Reviewers")}</span>
              <span>{msg("Checks")}</span>
              <span>{msg("Merge")}</span>
            </>
          ) : (
            <span>{msg("Status")}</span>
          )}
          <span>{msg("Updated")}</span>
          <span />
        </div>

        {error ? (
          <div
            role="alert"
            className="border-b border-border/50 bg-destructive/10 px-(--rail-page-gutter) py-3 text-sm text-destructive"
          >
            {String(error)}
          </div>
        ) : null}

        {loading && rows.length === 0 ? (
          <div className="divide-y divide-border/40">
            {Array.from({ length: 12 }).map((_, i) => (
              <div
                key={i}
                className={cn("grid min-h-12 gap-3 rail-page-row-gutter py-2.5", gridClass)}
              >
                <div className={GITHUB_TASK_STICKY_ID_CELL_CLASS}>
                  <div className="h-6 w-16 animate-pulse rounded-md bg-muted/70" />
                </div>
                <div className={GITHUB_TASK_STICKY_TITLE_CELL_CLASS}>
                  <div className="h-3.5 w-3/5 animate-pulse rounded bg-muted/70" />
                  <div className="mt-1.5 h-3 w-2/5 animate-pulse rounded bg-muted/60" />
                </div>
                {!showPRColumns ? (
                  <div className="flex items-center">
                    <div className="h-5 w-12 animate-pulse rounded-full bg-muted/60" />
                  </div>
                ) : null}
                {showPRColumns ? (
                  <>
                    <div className="flex items-center">
                      <div className="h-5 w-20 animate-pulse rounded-full bg-muted/70" />
                    </div>
                    <div className="flex items-center">
                      <div className="h-5 w-20 animate-pulse rounded-full bg-muted/70" />
                    </div>
                    <div className="flex items-center">
                      <div className="h-5 w-20 animate-pulse rounded-full bg-muted/70" />
                    </div>
                  </>
                ) : (
                  <div className="flex items-center">
                    <div className="h-5 w-14 animate-pulse rounded-full bg-muted/70" />
                  </div>
                )}
                <div className="flex items-center">
                  <div className="h-3 w-16 animate-pulse rounded bg-muted/60" />
                </div>
                <div className="flex items-center justify-end">
                  <div className="h-6 w-18 animate-pulse rounded-md bg-muted/70" />
                </div>
              </div>
            ))}
          </div>
        ) : null}

        {!loading && rows.length === 0 && !error ? (
          <div className="px-4 py-10 text-center">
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
          <div className="divide-y divide-border/40">
            {rows.map((item) => {
              const isPR = item.kind === "PR";
              const isDraft = isPR && item.state.toLowerCase() === "draft";
              const repoName = repoNameById[item.projectId];
              const attached = getAttachedWorkspace(item);
              const numberText = item.id || `#${item.number}`;
              const idPill = (
                <span className="inline-flex items-center gap-1 rounded-md border border-border/40 px-1.5 py-0.5 text-muted-foreground">
                  {isPR ? (
                    isDraft ? (
                      <GitPullRequestDraft
                        className={cn("size-3", prIconTone(item.state))}
                        aria-hidden="true"
                      />
                    ) : (
                      <GitPullRequest
                        className={cn("size-3", prIconTone(item.state))}
                        aria-hidden="true"
                      />
                    )
                  ) : (
                    <CircleDot
                      className={cn(
                        "size-3",
                        item.state.toLowerCase() === "closed"
                          ? "text-purple-500 dark:text-purple-400"
                          : "text-emerald-600 dark:text-emerald-400",
                      )}
                      aria-hidden="true"
                    />
                  )}
                  <span className="font-mono text-[11px] font-normal">{numberText}</span>
                </span>
              );

              return (
                <div
                  key={`${item.projectId}:${item.kind}:${item.id}:${item.url}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => onOpenItem(item)}
                  onKeyDown={(event) => {
                    if (event.target !== event.currentTarget) return;
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      onOpenItem(item);
                    }
                  }}
                  className={cn(
                    "group/github-task-row grid min-h-12 cursor-pointer gap-3 rail-page-row-gutter py-2.5 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                    gridClass,
                  )}
                >
                  <div className={GITHUB_TASK_STICKY_ID_CELL_CLASS}>
                    {isDraft ? (
                      <Tooltip>
                        <TooltipTrigger asChild>{idPill}</TooltipTrigger>
                        <TooltipContent side="bottom" sideOffset={6}>
                          {msg("Draft")}
                        </TooltipContent>
                      </Tooltip>
                    ) : (
                      idPill
                    )}
                  </div>

                  <div className={GITHUB_TASK_STICKY_TITLE_CELL_CLASS}>
                    <div className="flex min-w-0 items-center gap-2">
                      <h3 className="truncate text-[13px] font-medium text-foreground">
                        {item.title}
                      </h3>
                      {isPR &&
                      item.state.toLowerCase() !== "open" &&
                      item.state.toLowerCase() !== "draft" ? (
                        <span
                          className={cn(
                            "inline-flex shrink-0 items-center rounded-full border px-1.5 py-0 text-[10px] font-medium",
                            statusBadgeClass(item.state),
                          )}
                        >
                          {stateLabel(item.state)}
                        </span>
                      ) : null}
                      {multiRepo && repoName ? (
                        <span className="shrink-0 truncate rounded-sm border border-border/50 bg-muted/40 px-1.5 py-0 text-[11px] text-muted-foreground">
                          {repoName}
                        </span>
                      ) : null}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[12px] text-muted-foreground">
                      {!multiRepo && repoName ? <span>{repoName}</span> : null}
                      {isDraft ? (
                        <>
                          {!multiRepo && repoName ? <span aria-hidden="true">·</span> : null}
                          <span>{msg("Draft")}</span>
                        </>
                      ) : null}
                      {item.branch ? (
                        <span className="max-w-[180px] truncate font-mono text-[11px]">
                          {item.branch}
                        </span>
                      ) : null}
                      {attached ? (
                        <span className="inline-flex min-w-0 items-center gap-1">
                          <FolderKanban className="size-3 shrink-0" />
                          <span className="truncate">{attached.label}</span>
                        </span>
                      ) : null}
                      {(item.labels ?? []).slice(0, 3).map((lbl) => (
                        <span
                          key={lbl}
                          className="rounded-full border border-border/40 bg-muted/30 px-1.5 py-0 text-[10px] text-muted-foreground"
                        >
                          {lbl}
                        </span>
                      ))}
                    </div>
                  </div>

                  {!showPRColumns ? (
                    <div className="flex min-w-0 items-center text-xs text-muted-foreground">
                      <PeopleChips people={item.assignees} />
                    </div>
                  ) : null}

                  {showPRColumns ? (
                    <>
                      <div className="flex min-w-0 items-center">
                        <PeopleChips people={item.reviewers} />
                      </div>
                      <div className="flex min-w-0 items-center">
                        <ChecksBadge checks={item.checks} />
                      </div>
                      <div className="flex min-w-0 items-center">
                        <span
                          className={cn(
                            "inline-flex max-w-full items-center rounded-full border px-2 py-0.5 text-[11px] font-medium",
                            statusBadgeClass(item.state),
                          )}
                        >
                          <span className="truncate">{stateLabel(item.state)}</span>
                        </span>
                      </div>
                    </>
                  ) : (
                    <div className="flex items-center">
                      <span
                        className={cn(
                          "inline-flex max-w-full items-center rounded-full border px-2 py-0.5 text-[11px] font-medium",
                          statusBadgeClass(item.state),
                        )}
                      >
                        <span className="truncate">{stateLabel(item.state)}</span>
                      </span>
                    </div>
                  )}

                  <Tooltip>
                    <TooltipTrigger asChild>
                      <div className="flex items-center text-[11px] text-muted-foreground">
                        {formatRelativeDate(item.updated)}
                      </div>
                    </TooltipTrigger>
                    <TooltipContent side="bottom" sideOffset={6}>
                      {new Date(item.updated).toLocaleString()}
                    </TooltipContent>
                  </Tooltip>

                  <div className="flex items-center justify-end gap-1">
                    <Button
                      type="button"
                      variant={attached ? "default" : "outline"}
                      size="xs"
                      onClick={(event) => {
                        event.stopPropagation();
                        if (attached) {
                          onOpenWorkspace(attached.id);
                        } else {
                          onStartWorkspace(item);
                        }
                      }}
                      className={cn(
                        "min-w-[72px] gap-1 font-semibold",
                        attached ? "shadow-xs" : "bg-background/80",
                      )}
                      aria-label={
                        attached
                          ? isPR
                            ? msg("Resume workspace")
                            : msg("Open workspace")
                          : msg("Start workspace")
                      }
                    >
                      {attached ? (isPR ? msg("Resume") : msg("Open")) : msg("Start")}
                      <ArrowRight className="size-3" />
                    </Button>
                    <DropdownMenu modal={false}>
                      <DropdownMenuTrigger asChild>
                        <button
                          type="button"
                          onClick={(e) => e.stopPropagation()}
                          className="rounded-lg p-1.5 text-muted-foreground transition hover:bg-muted/60 hover:text-foreground"
                          aria-label={msg("More actions")}
                        >
                          <EllipsisVertical className="size-4" />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
                        {attached ? (
                          <DropdownMenuItem onSelect={() => onStartWorkspace(item)}>
                            <Plus className="size-4" />
                            {msg("Start new workspace")}
                          </DropdownMenuItem>
                        ) : null}
                        <DropdownMenuItem onSelect={() => onOpenExternal(item.url)}>
                          <ExternalLink className="size-4" />
                          {msg("Open in browser")}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}
      </RailPageScroll>
    </div>
  );
}
