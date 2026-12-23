import { VirtualizedList } from "../../../shared/ui/virtualized-list";
import { useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Clipboard,
  Copy,
  ExternalLink,
  FileText,
  Layers,
  Link2,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "../../../shared/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "../../../shared/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../../shared/ui/dropdown-menu";
import { SelectField } from "../../../shared/ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../../shared/ui/tooltip";
import { cn } from "@/lib/utils";
import { msg } from "../../../shared/i18n/use-translate";
import { browse } from "../data";
import {
  buildJiraIssuePrompt,
  formatJiraEstimate,
  formatRelativeDate,
  groupJiraIssuesByStatus,
  JIRA_LIST_COLUMNS,
  jiraListColumnVisibility,
  jiraPriorityTone,
  jiraStatusTone,
  type JiraListColumn,
  type JiraListColumnId,
} from "./helpers";
import type {
  JiraIssue,
  JiraProjectStatusOrder,
  JiraSortColumn,
  JiraSortDirection,
} from "./types";

import { JiraWorkspaceLinks, type JiraLinkedWorkspace } from "./JiraWorkspaceLinks";

const issueKey = (issue: JiraIssue) => `${issue.siteId ?? "site"}:${issue.id || issue.key}`;

interface JiraIssueListProps {
  viewport: HTMLDivElement | null;
  issues: JiraIssue[];
  visibleColumns: ReadonlySet<JiraListColumnId>;
  sortColumn: JiraSortColumn;
  sortDirection: JiraSortDirection;
  onToggleSort: (column: JiraSortColumn) => void;
  onSelectIssue: (issue: JiraIssue) => void;
  onStartWorkspace: (issue: JiraIssue) => void;
  onOpenWorkspace?: (workspaceId: string) => void;
  getIssueWorkspaces?: (issue: JiraIssue) => readonly JiraLinkedWorkspace[];
  statusOrder?: JiraProjectStatusOrder;
  showSiteContext?: boolean;
  selectedIssue?: JiraIssue | null;
}

const SORTABLE_COLUMNS = new Set<JiraListColumnId>([
  "key",
  "title",
  "status",
  "priority",
  "assignee",
  "updated",
]);

const MUTED_CELL = "block truncate text-xs leading-tight text-muted-foreground";

function copyToClipboard(text: string, label: string) {
  void navigator.clipboard.writeText(text).then(
    () => toast.success(label),
    () => toast.error(msg("Failed to copy")),
  );
}

function JiraCopyMenuItems({
  issue,
  asContext,
}: {
  issue: JiraIssue;
  asContext?: boolean;
}) {
  const Item = asContext ? ContextMenuItem : DropdownMenuItem;
  const Separator = asContext ? ContextMenuSeparator : DropdownMenuSeparator;
  return (
    <>
      <Item onSelect={() => copyToClipboard(issue.key, msg("Copied issue key"))}>
        <Copy className="size-3.5" />
        {msg("Copy issue key")}
      </Item>
      <Item onSelect={() => copyToClipboard(issue.url, msg("Copied link"))}>
        <Link2 className="size-3.5" />
        {msg("Copy link")}
      </Item>
      <Item
        onSelect={() =>
          copyToClipboard(`${issue.key}: ${issue.title}`, msg("Copied key and title"))
        }
      >
        <Clipboard className="size-3.5" />
        {msg("Copy key and title")}
      </Item>
      <Separator />
      <Item
        onSelect={() =>
          copyToClipboard(buildJiraIssuePrompt(issue), msg("Copied issue prompt"))
        }
      >
        <FileText className="size-3.5" />
        {msg("Copy issue prompt")}
      </Item>
    </>
  );
}

function JiraIssueCell({
  column,
  issue,
}: {
  column: JiraListColumnId;
  issue: JiraIssue;
}) {
  switch (column) {
    case "status": {
      const tone = jiraStatusTone(issue.status);
      return (
        <div className="flex min-w-0">
          <span
            className={cn(
              "inline-flex max-w-full items-center rounded-full border px-2 py-0.5 text-2xs leading-tight font-medium",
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
        <span className={cn("block truncate text-xs leading-tight", jiraPriorityTone(issue.priority?.name))}>
          {issue.priority?.name ?? msg("No priority")}
        </span>
      );
    case "assignee":
      return (
        <div className="flex min-w-0 items-center gap-2 text-xs leading-tight text-muted-foreground">
          {issue.assignee?.avatarUrl ? (
            <img
              src={issue.assignee.avatarUrl}
              alt={issue.assignee.displayName}
              className="size-5 shrink-0 rounded-full object-cover"
            />
          ) : (
            <span className="flex size-5 shrink-0 items-center justify-center rounded-full border border-border/50 bg-muted/40 text-3xs leading-tight">
              {issue.assignee?.displayName?.slice(0, 1) ?? "-"}
            </span>
          )}
          <span className="truncate">{issue.assignee?.displayName ?? msg("Unassigned")}</span>
        </div>
      );
    case "parent":
      if (!issue.parent) {
        return <span className={MUTED_CELL}>–</span>;
      }
      return (
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="flex min-w-0 items-center gap-1.5 text-xs leading-tight text-muted-foreground">
              <span className="shrink-0 rounded-sm border border-border bg-muted px-1 font-mono text-3xs leading-tight text-muted-foreground">
                {issue.parent.key}
              </span>
              <span className="truncate">{issue.parent.title}</span>
            </span>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={6}>
            {issue.parent.title || issue.parent.key}
          </TooltipContent>
        </Tooltip>
      );
    case "sprint":
      return <span className={MUTED_CELL}>{issue.sprint || "–"}</span>;
    case "storyPoints":
      return (
        <span className={cn(MUTED_CELL, "text-right tabular-nums")}>
          {issue.storyPoints !== undefined ? String(issue.storyPoints) : "–"}
        </span>
      );
    case "originalEstimate":
      return (
        <span className={cn(MUTED_CELL, "text-right tabular-nums")}>
          {formatJiraEstimate(issue.originalEstimateSeconds)}
        </span>
      );
    case "remainingEstimate":
      return (
        <span className={cn(MUTED_CELL, "text-right tabular-nums")}>
          {formatJiraEstimate(issue.remainingEstimateSeconds)}
        </span>
      );
    case "updated":
      return (
        <Tooltip>
          <TooltipTrigger asChild>
            <div className="block min-w-0 truncate text-xs leading-tight text-muted-foreground">
              {formatRelativeDate(issue.updatedAt)}
            </div>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={6}>
            {new Date(issue.updatedAt).toLocaleString()}
          </TooltipContent>
        </Tooltip>
      );
    case "key":
    case "title":
      return null;
  }
}

function JiraIssueRow({
  issue,
  columns,
  selected,
  showSiteContext,
  workspaces,
  onSelectIssue,
  onStartWorkspace,
  onOpenWorkspace,
}: {
  issue: JiraIssue;
  columns: readonly JiraListColumn[];
  selected: boolean;
  showSiteContext: boolean;
  workspaces: readonly JiraLinkedWorkspace[];
  onSelectIssue: (issue: JiraIssue) => void;
  onStartWorkspace: (issue: JiraIssue) => void;
  onOpenWorkspace?: (workspaceId: string) => void;
}) {
  const labels = issue.labels.slice(0, 3);
  const tone = jiraStatusTone(issue.status);
  const contextLabel =
    showSiteContext && issue.siteName
      ? `${issue.siteName} / ${issue.project.key}`
      : issue.project.key;

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          role="button"
          tabIndex={0}
          aria-current={selected ? "true" : undefined}
          data-current={selected ? "true" : undefined}
          onClick={() => onSelectIssue(issue)}
          onKeyDown={(event) => {
            if (event.target !== event.currentTarget) return;
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              onSelectIssue(issue);
            }
          }}
          className={cn(
            "group/row grid min-h-12 cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rail-page-row-gutter py-2 text-left transition hover:bg-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring @3xl:grid-cols-(--jira-cols-md) @3xl:min-w-(--jira-min-md) @5xl:grid-cols-(--jira-cols-lg) @5xl:min-w-(--jira-min-lg) @7xl:grid-cols-(--jira-cols-xl) @7xl:min-w-(--jira-min-xl)",
            selected && "bg-accent",
          )}
        >
          <span className="block truncate font-mono text-xs leading-tight text-muted-foreground @max-3xl:!hidden">
            {issue.key}
          </span>

          <div className="min-w-0">
            <div className="flex min-w-0 items-center gap-2">
              <span className="shrink-0 font-mono text-2xs leading-tight text-muted-foreground @3xl:hidden">
                {issue.key}
              </span>
              <h3 className="min-w-0 truncate text-ui font-medium text-foreground">
                {issue.title}
              </h3>
            </div>
            <JiraWorkspaceLinks workspaces={workspaces} />
            <div className="mt-1 flex min-w-0 items-center gap-1.5 @3xl:!hidden">
              <span
                className={cn(
                  "inline-flex min-w-0 items-center rounded-full border px-1.5 py-0.5 text-2xs leading-tight font-medium",
                  tone.bg,
                  tone.text,
                  tone.border,
                )}
              >
                <span className="truncate">{issue.status.name}</span>
              </span>
              <span className={cn("shrink-0 text-2xs", jiraPriorityTone(issue.priority?.name))}>
                {issue.priority?.name ?? msg("No priority")}
              </span>
              <span className="min-w-0 truncate text-2xs leading-tight text-muted-foreground">
                {issue.assignee?.displayName ?? msg("Unassigned")}
              </span>
            </div>
            <div className="mt-1 flex min-w-0 items-center gap-1 @max-5xl:!hidden">
              <span className="max-w-[160px] truncate text-3xs leading-tight text-muted-foreground @7xl:!hidden">
                {contextLabel}
              </span>
              {labels.map((lbl) => (
                <span
                  key={lbl}
                  className="max-w-[140px] truncate rounded-full border border-border/50 bg-muted/35 px-1.5 py-0.5 text-3xs leading-tight text-muted-foreground"
                >
                  {lbl}
                </span>
              ))}
              {issue.labels.length > labels.length ? (
                <span className="text-3xs leading-tight text-muted-foreground">
                  +{issue.labels.length - labels.length}
                </span>
              ) : null}
            </div>
          </div>

          {columns
            .filter((col) => !col.locked)
            .map((col) => (
              <div
                key={col.id}
                className={cn("min-w-0 @max-3xl:!hidden", jiraListColumnVisibility(col.id))}
              >
                <JiraIssueCell column={col.id} issue={issue} />
              </div>
            ))}

          <div className="flex shrink-0 items-center justify-end gap-1">
            <DropdownMenu modal={false}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={msg("Copy issue context")}
                      onClick={(event) => event.stopPropagation()}
                    >
                      <Clipboard className="size-3.5" />
                    </Button>
                  </DropdownMenuTrigger>
                </TooltipTrigger>
                <TooltipContent side="bottom" sideOffset={6}>
                  {msg("Copy issue context")}
                </TooltipContent>
              </Tooltip>
              <DropdownMenuContent align="end" onClick={(event) => event.stopPropagation()}>
                <JiraCopyMenuItems issue={issue} />
              </DropdownMenuContent>
            </DropdownMenu>

            {onOpenWorkspace && workspaces.length > 0 ? (
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="xs"
                    aria-label={msg("Linked workspaces")}
                    onClick={(event) => event.stopPropagation()}
                  >
                    <Layers className="size-3.5" />
                    <span>{workspaces.length}</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" onClick={(event) => event.stopPropagation()}>
                  {workspaces.map((ws) => (
                    <DropdownMenuItem key={ws.id} onSelect={() => onOpenWorkspace(ws.id)}>
                      <Layers className="size-3.5" />
                      <span className="min-w-0 truncate">
                        {ws.displayName || ws.branch || ws.path}
                      </span>
                    </DropdownMenuItem>
                  ))}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => onStartWorkspace(issue)}>
                    <ArrowRight className="size-3.5" />
                    {msg("Start new workspace")}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    onClick={(event) => {
                      event.stopPropagation();
                      onStartWorkspace(issue);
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
            )}

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  onClick={(event) => {
                    event.stopPropagation();
                    void browse(issue.url);
                  }}
                  aria-label={msg("Open in Jira")}
                >
                  <ExternalLink className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom" sideOffset={6}>
                {msg("Open in Jira")}
              </TooltipContent>
            </Tooltip>
          </div>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent onClick={(event) => event.stopPropagation()}>
        <JiraCopyMenuItems issue={issue} asContext />
      </ContextMenuContent>
    </ContextMenu>
  );
}

export function JiraIssueSortHeader({
  columns,
  sortColumn,
  sortDirection,
  onToggleSort,
}: {
  columns: readonly JiraListColumn[];
  sortColumn: JiraSortColumn;
  sortDirection: JiraSortDirection;
  onToggleSort: (column: JiraSortColumn) => void;
}) {
  return (
    <>
      <div className="sticky top-0 z-10 grid h-8 flex-none grid-cols-(--jira-cols-md) @3xl:min-w-(--jira-min-md) items-center gap-3 border-b border-border/50 bg-background rail-page-row-gutter text-2xs leading-tight font-medium uppercase tracking-[0.05em] text-muted-foreground @max-3xl:!hidden @5xl:grid-cols-(--jira-cols-lg) @5xl:min-w-(--jira-min-lg) @7xl:grid-cols-(--jira-cols-xl) @7xl:min-w-(--jira-min-xl)">
        {columns.map((col) => {
          const sortable = SORTABLE_COLUMNS.has(col.id);
          const isRightAligned =
            col.id === "storyPoints" ||
            col.id === "originalEstimate" ||
            col.id === "remainingEstimate";
          if (!sortable) {
            return (
              <span
                key={col.id}
                className={cn(
                  "truncate text-2xs leading-tight font-semibold tracking-[0.05em] uppercase",
                  isRightAligned && "text-right",
                  jiraListColumnVisibility(col.id),
                )}
              >
                {msg(col.label)}
              </span>
            );
          }
          const active = sortColumn === col.id;
          return (
            <button
              key={col.id}
              type="button"
              onClick={() => onToggleSort(col.id as JiraSortColumn)}
              aria-pressed={active}
              className={cn(
                "flex items-center gap-1 rounded-sm text-left text-2xs leading-tight font-semibold tracking-[0.05em] uppercase select-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none",
                isRightAligned && "justify-end text-right",
                jiraListColumnVisibility(col.id),
              )}
            >
              <span className="truncate">{msg(col.label)}</span>
              {active &&
                (sortDirection === "asc" ? (
                  <ArrowUp aria-hidden="true" className="size-3 shrink-0" />
                ) : (
                  <ArrowDown aria-hidden="true" className="size-3 shrink-0" />
                ))}
            </button>
          );
        })}
        <span />
      </div>

      <div className="hidden h-10 flex-none items-center gap-2 border-b border-border/50 bg-background px-3 @max-3xl:!flex">
        <span className="shrink-0 text-2xs leading-tight font-semibold tracking-[0.05em] text-muted-foreground uppercase">
          {msg("Sort by")}
        </span>
        <SelectField
          size="xs"
          aria-label={msg("Sort by")}
          value={sortColumn}
          className="min-w-0 flex-1"
          onValueChange={(value) => {
            if (SORTABLE_COLUMNS.has(value as JiraListColumnId)) {
              onToggleSort(value as JiraSortColumn);
            }
          }}
          options={columns
            .filter((c) => SORTABLE_COLUMNS.has(c.id))
            .map((c) => ({ value: c.id, label: msg(c.label) }))}
        />
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={sortDirection === "asc" ? msg("Ascending") : msg("Descending")}
          onClick={() => onToggleSort(sortColumn)}
        >
          {sortDirection === "asc" ? (
            <ArrowUp aria-hidden="true" className="size-3.5" />
          ) : (
            <ArrowDown aria-hidden="true" className="size-3.5" />
          )}
        </Button>
      </div>
    </>
  );
}

export function JiraIssueList({
  viewport,
  issues,
  visibleColumns,
  sortColumn,
  sortDirection,
  onSelectIssue,
  onStartWorkspace,
  onOpenWorkspace,
  getIssueWorkspaces,
  statusOrder,
  showSiteContext = false,
  selectedIssue,
}: JiraIssueListProps) {
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => new Set());
  const columns = useMemo(
    () => JIRA_LIST_COLUMNS.filter((c) => visibleColumns.has(c.id)),
    [visibleColumns],
  );
  const sections = useMemo(
    () =>
      groupJiraIssuesByStatus(
        issues,
        statusOrder,
        sortColumn === "status" ? sortDirection : "asc",
      ),
    [issues, statusOrder, sortColumn, sortDirection],
  );

  function toggleGroup(key: string) {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  }

  return (
    <div className="jira-list">
      {sections.map((section) => {
        const open = !collapsedGroups.has(section.key);
        return (
          <section key={section.key}>
            <div className="bg-muted/35">
              <button
                type="button"
                aria-expanded={open}
                onClick={() => toggleGroup(section.key)}
                className="flex h-9 w-full items-center gap-2 rail-page-row-gutter text-left transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                <span className="min-w-0 truncate text-ui font-medium text-foreground">
                  {section.label}
                </span>
                <span className="shrink-0 text-2xs font-normal text-muted-foreground tabular-nums">
                  {section.issues.length}
                </span>
                {open ? (
                  <ChevronDown className="size-3 shrink-0 text-muted-foreground" />
                ) : (
                  <ChevronRight className="size-3 shrink-0 text-muted-foreground" />
                )}
              </button>
            </div>
            {open ? (
              <div className="divide-y divide-border/50 border-t border-border/50">
                <VirtualizedList
                  rows={section.issues}
                  scrollElement={viewport}
                  getRowKey={issueKey}
                  estimateRowHeightPx={56}
                  renderRow={(issue) => (
                    <JiraIssueRow
                      key={issueKey(issue)}
                      issue={issue}
                      columns={columns}
                      selected={selectedIssue?.key === issue.key && selectedIssue.siteId === issue.siteId}
                      showSiteContext={showSiteContext}
                      workspaces={getIssueWorkspaces?.(issue) ?? []}
                      onSelectIssue={onSelectIssue}
                      onStartWorkspace={onStartWorkspace}
                      onOpenWorkspace={onOpenWorkspace}
                    />
                  )}
                />
              </div>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}
