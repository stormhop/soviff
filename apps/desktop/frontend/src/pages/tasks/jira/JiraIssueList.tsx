import { VirtualizedList } from "../../../shared/ui/virtualized-list";
import { useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowDownWideNarrow,
  ArrowUp,
  ArrowUpNarrowWide,
  ChevronDown,
  ChevronRight,
  Clipboard,
  Copy,
  ExternalLink,
  FileText,
  Link2,
  MessageSquare,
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
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../../shared/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../../shared/ui/tooltip";
import { copyText } from "../../../shared/lib/clipboard";
import { cn } from "@/lib/utils";
import { msg } from "../../../shared/i18n/use-translate";
import { browse } from "../data";
import {
  buildJiraIssuePrompt,
  countJiraIssues,
  formatJiraEstimate,
  formatRelativeDate,
  groupJiraIssuesByStatus,
  jiraIssueId,
  jiraIssueRows,
  jiraPriorityTone,
  JIRA_LIST_COLUMNS,
  jiraListColumnVisibility,
  type JiraListColumn,
  type JiraIssueNode,
  type JiraIssueRow as JiraIssueRowData,
  type JiraListColumnId,
} from "./helpers";
import type {
  JiraIssue,
  JiraProjectStatusOrder,
  JiraSortColumn,
  JiraSortDirection,
} from "./types";

import type { Thread } from "../../../entities/session/model/types";
import type { JiraIssueTarget } from "./issue-data";
import { IssueTypeIcon, Person, PriorityIcon, StatusPill } from "./JiraBits";
import { ChatBadge } from "./JiraBoard";
import { JiraWorkspaceLinks, type JiraLinkedWorkspace } from "./JiraWorkspaceLinks";

const rowKey = (row: JiraIssueRowData) => jiraIssueId(row.issue);

interface JiraIssueListProps {
  viewport: HTMLDivElement | null;
  tree: readonly JiraIssueNode[];
  visibleColumns: ReadonlySet<JiraListColumnId>;
  sortColumn: JiraSortColumn;
  sortDirection: JiraSortDirection;
  onSelectIssue: (issue: JiraIssue) => void;
  onStartChat: (issue: JiraIssue) => void;
  chatsFor: (issue: JiraIssueTarget) => readonly Thread[];
  getIssueWorkspaces?: (issue: JiraIssue) => readonly JiraLinkedWorkspace[];
  statusOrder?: JiraProjectStatusOrder;
  selectedIssue?: JiraIssueTarget | null;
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
  void copyText(text).then(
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
    case "status":
      return <StatusPill status={issue.status} />;
    case "priority":
      return (
        <span className="flex min-w-0 items-center gap-1 text-xs">
          <PriorityIcon name={issue.priority?.name} />
          <span className="truncate">{issue.priority?.name ?? msg("No priority")}</span>
        </span>
      );
    case "assignee":
      return (
        <div className="flex min-w-0 items-center gap-2 text-xs leading-tight text-muted-foreground">
          {issue.assignee ? <Person user={issue.assignee} siteId={issue.siteId} /> : <span className="truncate">{msg("Unassigned")}</span>}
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

function SubtaskToggle({ issue, depth, open, onToggle }: { issue: JiraIssue; depth: number; open?: boolean; onToggle: (issue: JiraIssue, open: boolean) => void }) {
  const Icon = open ? ChevronDown : ChevronRight;
  return (
    <span className="flex shrink-0 items-center" style={{ paddingLeft: depth * 14 }}>
      {open === undefined ? <span className="size-4" /> : (
        <button
          type="button"
          aria-expanded={open}
          aria-label={open ? msg("Hide subtasks of {{key}}", { key: issue.key }) : msg("Show subtasks of {{key}}", { key: issue.key })}
          className="grid size-4 place-items-center rounded-sm text-muted-foreground hover:bg-foreground/10 hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
          onClick={(event) => {
            event.stopPropagation();
            onToggle(issue, !open);
          }}
        >
          <Icon className="size-3" />
        </button>
      )}
    </span>
  );
}

function JiraIssueRow({
  issue,
  depth,
  open,
  nested,
  onToggle,
  columns,
  selected,
  workspaces,
  onSelectIssue,
  onStartChat,
  chats,
}: {
  issue: JiraIssue;
  depth: number;
  open?: boolean;
  nested: boolean;
  onToggle: (issue: JiraIssue, open: boolean) => void;
  columns: readonly JiraListColumn[];
  selected: boolean;
  workspaces: readonly JiraLinkedWorkspace[];
  onSelectIssue: (issue: JiraIssue) => void;
  onStartChat: (issue: JiraIssue) => void;
  chats: readonly Thread[];
}) {
  const toggle = nested && <SubtaskToggle issue={issue} depth={depth} open={open} onToggle={onToggle} />;

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          role="button"
          data-issue-key={issue.key}
          data-depth={depth}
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
            "group/row relative grid min-h-[34px] cursor-pointer grid-cols-[minmax(0,1fr)] items-center gap-3 rail-page-row-gutter py-1 text-left transition hover:bg-accent focus-within:bg-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring @3xl:grid-cols-(--jira-cols-md) @3xl:min-w-(--jira-min-md) @5xl:grid-cols-(--jira-cols-lg) @5xl:min-w-(--jira-min-lg) @7xl:grid-cols-(--jira-cols-xl) @7xl:min-w-(--jira-min-xl)",
            selected && "bg-accent",
          )}
        >
          <span className="flex min-w-0 items-center gap-1.5 text-xs text-primary @max-3xl:!hidden">
            {toggle}
            <IssueTypeIcon name={issue.issueType.name} subtask={issue.issueType.subtask} />
            <span className="truncate">{issue.key}</span>
          </span>

          <div className="min-w-0">
            <div className="flex min-w-0 items-center gap-2">
              <span className="flex shrink-0 items-center gap-1 text-xs text-primary @3xl:hidden">
                {toggle}
                <IssueTypeIcon name={issue.issueType.name} subtask={issue.issueType.subtask} />{issue.key}
              </span>
              <h3 className="min-w-0 truncate text-ui font-medium text-foreground">
                {issue.title}
              </h3>
              {chats.length > 0 && <ChatBadge chats={chats} />}
              <JiraWorkspaceLinks workspaces={workspaces} />
              <span className="ml-auto flex shrink-0 items-center gap-2 @3xl:hidden">
                {depth > 0 && <StatusPill status={issue.status} />}
                {jiraPriorityTone(issue.priority?.name).endsWith("-high") && <PriorityIcon name={issue.priority?.name} />}
                <span className="grid size-5 place-items-center">
                  {issue.assignee && <Person user={issue.assignee} siteId={issue.siteId} compact />}
                </span>
              </span>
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

          <div className="flex shrink-0 items-center justify-end gap-1 opacity-0 transition-opacity group-hover/row:opacity-100 group-focus-visible/row:opacity-100 focus-within:opacity-100 @max-3xl:pointer-events-none @max-3xl:absolute @max-3xl:inset-y-0 @max-3xl:right-[calc(var(--rail-page-row-end,var(--rail-page-gutter))+28px)] @max-3xl:bg-accent @max-3xl:pl-2 @max-3xl:group-hover/row:pointer-events-auto @max-3xl:focus-within:pointer-events-auto">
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

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={msg("Start chat")}
                  onClick={(event) => {
                    event.stopPropagation();
                    onStartChat(issue);
                  }}
                >
                  <MessageSquare className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom" sideOffset={6}>
                {msg("Start chat")}
              </TooltipContent>
            </Tooltip>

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
    <div className="sticky top-0 z-10 grid h-8 flex-none grid-cols-(--jira-cols-md) @3xl:min-w-(--jira-min-md) items-center gap-3 border-b border-border/50 bg-background jira-list-head text-2xs leading-tight font-medium text-muted-foreground @max-3xl:!hidden @5xl:grid-cols-(--jira-cols-lg) @5xl:min-w-(--jira-min-lg) @7xl:grid-cols-(--jira-cols-xl) @7xl:min-w-(--jira-min-xl)">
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
                "truncate text-2xs leading-tight font-medium",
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
              "flex items-center gap-1 rounded-sm text-left text-2xs leading-tight font-medium select-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none",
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
  );
}

export function JiraSortMenu({
  columns,
  sortColumn,
  sortDirection,
  onSort,
}: {
  columns: readonly JiraListColumn[];
  sortColumn: JiraSortColumn;
  sortDirection: JiraSortDirection;
  onSort: (column: JiraSortColumn, direction: JiraSortDirection) => void;
}) {
  const sortable = JIRA_LIST_COLUMNS.filter((col) => SORTABLE_COLUMNS.has(col.id) && (columns.includes(col) || col.id === sortColumn));
  const current = sortable.find((col) => col.id === sortColumn);
  const label = msg("Sort by") + ": " + (current ? msg(current.label) : "");
  const Direction = sortDirection === "asc" ? ArrowUpNarrowWide : ArrowDownWideNarrow;
  return (
    <DropdownMenu modal={false}>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost-muted" size="icon-toolbar" aria-label={label} className="@3xl/jira-list:hidden">
              <Direction className="size-3.5" />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom">{label}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>{msg("Sort by")}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={sortColumn} onValueChange={(next) => onSort(next as JiraSortColumn, next === "updated" ? "desc" : "asc")}>
          {sortable.map((col) => (
            <DropdownMenuRadioItem key={col.id} value={col.id} indicator="check">{msg(col.label)}</DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuRadioGroup value={sortDirection} onValueChange={(next) => onSort(sortColumn, next as JiraSortDirection)}>
          <DropdownMenuRadioItem value="asc" indicator="check">{msg("Ascending")}</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="desc" indicator="check">{msg("Descending")}</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function JiraIssueList({
  viewport,
  tree,
  visibleColumns,
  sortColumn,
  sortDirection,
  onSelectIssue,
  onStartChat,
  chatsFor,
  getIssueWorkspaces,
  statusOrder,
  selectedIssue,
}: JiraIssueListProps) {
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => new Set());
  const columns = useMemo(
    () => JIRA_LIST_COLUMNS.filter((c) => visibleColumns.has(c.id)),
    [visibleColumns],
  );
  const [toggled, setToggled] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const nested = tree.some((node) => node.children.length > 0);
  const sections = useMemo(() => {
    const nodes = new Map(tree.map((node) => [node.issue, node]));
    return groupJiraIssuesByStatus(
      tree.map((node) => node.issue),
      statusOrder,
      sortColumn === "status" ? sortDirection : "asc",
    ).map((section) => {
      const roots = section.issues.map((issue) => nodes.get(issue)!);
      return { ...section, count: countJiraIssues(roots), rows: jiraIssueRows(roots, toggled) };
    });
  }, [tree, toggled, statusOrder, sortColumn, sortDirection]);
  const toggleIssue = (issue: JiraIssue, open: boolean) => setToggled((prev) => new Map(prev).set(jiraIssueId(issue), open));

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
            <div>
              <button
                type="button"
                aria-expanded={open}
                onClick={() => toggleGroup(section.key)}
                className="flex h-9 w-full items-center gap-2 rail-page-row-gutter text-left transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                <span className="min-w-0 truncate text-xs font-medium text-muted-foreground">
                  {section.label}
                </span>
                <span className="shrink-0 text-2xs font-normal text-muted-foreground tabular-nums">
                  {section.count}
                </span>
                {open ? (
                  <ChevronDown className="size-3 shrink-0 text-muted-foreground" />
                ) : (
                  <ChevronRight className="size-3 shrink-0 text-muted-foreground" />
                )}
              </button>
            </div>
            {open ? (
              <div className="divide-y divide-border/50">
                <VirtualizedList
                  rows={section.rows}
                  scrollElement={viewport}
                  getRowKey={rowKey}
                  estimateRowHeightPx={34}
                  renderRow={({ issue, depth, open }) => (
                    <JiraIssueRow
                      key={jiraIssueId(issue)}
                      issue={issue}
                      depth={depth}
                      open={open}
                      nested={nested}
                      onToggle={toggleIssue}
                      columns={columns}
                      selected={selectedIssue?.key === issue.key && selectedIssue.siteId === issue.siteId}
                      workspaces={getIssueWorkspaces?.(issue) ?? []}
                      onSelectIssue={onSelectIssue}
                      onStartChat={onStartChat}
                      chats={chatsFor(issue)}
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
