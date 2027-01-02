import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import {
  ExternalLink,
  FolderKanban,
  MessageSquare,
  MoreHorizontal,
} from "lucide-react";
import { reportError } from "../../shared/api/activity";
import { msg } from "../../shared/i18n/english";
import { Button } from "../../shared/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../shared/ui/dropdown-menu";
import { SkeletonRows } from "../../shared/ui/skeleton";
import { RailPageScroll } from "../rail-page/RailPage";
import { browse, type Task } from "./data";
import { GitLabLabels, GitLabPeople, GitLabPerson } from "./gitlab/GitLabBits";
import { IssueChat } from "./gitlab/ReviewAgent";
import { IssueDetail, IssueState } from "./issue/IssueDetail";
import { openIssue } from "./issue/open-issue";
import { formatRelativeDate } from "./jira/helpers";
import type { ListHandle, ListPosition } from "../../shared/ui/virtualized-list";
import { TaskRows } from "./TaskRows";
import type { AttachedWorkspaceInfo } from "./use-task-workspaces";

function IssueActions({ item, workspace }: { item: Task; workspace: AttachedWorkspaceInfo | null }) {
  return (
    <div className="issue-row-actions" onClick={(event) => event.stopPropagation()}>
      <IssueChat task={item} workspace={workspace} />
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button size="icon-xs" variant="ghost-muted" aria-label={msg("More actions")}>
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => void browse(item.url).catch(reportError)}>
            <ExternalLink />
            {msg("Open in browser")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

export type IssuePosition = ListPosition & { url: string };

export function IssueList({
  rows,
  provider,
  spaceId,
  accountId,
  loading,
  error,
  split,
  repoNameById,
  attached,
  position,
}: {
  rows: Task[];
  provider: string;
  spaceId: string;
  accountId: string;
  loading: boolean;
  error?: string;
  split: boolean;
  repoNameById: Record<string, string>;
  attached: (item: Task) => AttachedWorkspaceInfo | null;
  position: RefObject<IssuePosition>;
}) {
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  const [selected, select] = useState(position.current.url);
  const [restore] = useState(position.current);
  const list = useRef<ListHandle>(null);
  const [opened, setOpened] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (viewport) viewport.scrollTop = restore.scroll;
  }, [viewport, restore]);
  useLayoutEffect(() => {
    opened?.focus({ preventScroll: true });
  }, [opened]);
  const show = (row: Task) => {
    position.current = { ...(list.current?.snapshot() ?? restore), url: row.url };
    openIssue(row, spaceId);
  };
  const item = rows.find((row) => row.url === selected) ?? rows[0];
  const open = (row: Task) => (split ? select(row.url) : show(row));
  return (
    <div className={split ? "review-split issue-split" : "gl-list"} data-provider={provider}>
      <div className={split ? "issue-queue" : "gl-table"}>
        <RailPageScroll
          ref={setViewport}
          data-task-list-scroll={provider.toLowerCase()}
          className="gl-scroll scrollbar-sleek"
        >
          {error && (
            <div role="alert" className="p-3 text-ui text-destructive">
              {error}
            </div>
          )}
          {loading && !rows.length && <SkeletonRows rows={8} detail trailing className="p-3" />}
          {!!rows.length && (
            <TaskRows list={list} position={restore} rows={rows} viewport={viewport} rowHeight={59} className="issue-rows">
              {(row) => {
                const workspace = attached(row);
                return (
                  <div
                    role="button"
                    tabIndex={0}
                    ref={!split && row.url === restore.url ? setOpened : undefined}
                    className={split ? "review-row" : "gl-table-row"}
                    aria-current={split && row.url === item?.url ? "true" : undefined}
                    onClick={() => open(row)}
                    onKeyDown={(e) => {
                      if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
                      e.preventDefault();
                      open(row);
                    }}
                  >
                    <span className="flex items-center gap-2">
                      <IssueState state={row.state} compact={!split} />
                      {split && (
                        <time className="ml-auto text-xs text-muted-foreground">
                          {formatRelativeDate(row.updated, "en")}
                        </time>
                      )}
                    </span>
                    <div className="min-w-0">
                      <div className="gl-table-title">{row.title}</div>
                      <div className="gl-subline">
                        <span className="gl-path">
                          {row.repo || repoNameById[row.projectId]} {row.id}
                        </span>
                        {row.author && <GitLabPerson user={row.author} item={row} showName />}
                        <GitLabLabels labels={row.labels} colors={row.labelColors} />
                        {!!row.notesCount && (
                          <span className="inline-flex items-center gap-1">
                            <MessageSquare size={12} />
                            {row.notesCount}
                          </span>
                        )}
                        {workspace && (
                          <span className="inline-flex min-w-0 items-center gap-1">
                            <FolderKanban size={12} />
                            <span className="truncate">{workspace.label}</span>
                          </span>
                        )}
                        {row.branch && <code className="truncate">{row.branch}</code>}
                      </div>
                    </div>
                    {!split && (
                      <div className="gl-table-results">
                        <div className="flex items-center justify-end gap-2">
                          <IssueActions item={row} workspace={workspace} />
                          {!!row.assignees?.length && <GitLabPeople item={row} users={row.assignees} />}
                        </div>
                        <time dateTime={row.updated}>{formatRelativeDate(row.updated, "en")}</time>
                      </div>
                    )}
                  </div>
                );
              }}
            </TaskRows>
          )}
        </RailPageScroll>
      </div>
      {split && item && (
        <IssueDetail
          key={item.url}
          item={item}
          accountId={accountId}
          spaceId={spaceId}
          workspace={attached(item)}
          expand={() => show(item)}
        />
      )}
    </div>
  );
}
