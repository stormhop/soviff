import { useState } from "react";
import {
  CircleCheck,
  CircleDot,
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
import { browse, issueStateLabel, openItem, type Task } from "./data";
import { GitLabLabels, GitLabPeople, GitLabPerson } from "./gitlab/GitLabBits";
import { IssueChat } from "./gitlab/ReviewAgent";
import { IssueDialog } from "./IssueDialog";
import { formatRelativeDate } from "./jira/helpers";
import { TaskRows } from "./TaskRows";
import type { AttachedWorkspaceInfo } from "./use-task-workspaces";

function IssueState({ item }: { item: Task }) {
  const closed = item.state.toLowerCase() === "closed";
  const Icon = closed ? CircleCheck : CircleDot;
  return (
    <span className="gl-state" data-tone={closed ? "merged" : "success"}>
      <Icon />
      {issueStateLabel(item.state)}
    </span>
  );
}

function IssueActions({ item, workspace }: { item: Task; workspace: AttachedWorkspaceInfo | null }) {
  return (
    <div className="flex items-center justify-end gap-1" onClick={(event) => event.stopPropagation()}>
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
}) {
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  const [selected, select] = useState("");
  const item = rows.find((row) => row.url === selected) ?? rows[0];
  const open = (row: Task) => (split ? select(row.url) : openItem(row));
  return (
    <div className={split ? "review-split issue-split" : "gl-list"}>
      <div className={split ? "issue-queue" : "gl-table"}>
        {!split && (
          <div className="gl-table-row gl-table-header scrollbar-sleek">
            <span>{msg("Status")}</span>
            <span>{msg("Title")}</span>
            <span>{msg("Assignee")}</span>
            <span>{msg("Updated")}</span>
            <span />
          </div>
        )}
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
            <TaskRows rows={rows} viewport={viewport} rowHeight={67} className="issue-rows">
              {(row) => {
                const workspace = attached(row);
                return (
                  <div
                    role="button"
                    tabIndex={0}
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
                      <IssueState item={row} />
                      {split && (
                        <time className="ml-auto text-xs text-muted-foreground">
                          {formatRelativeDate(row.updated, "en")}
                        </time>
                      )}
                    </span>
                    <div className="min-w-0">
                      <div className="gl-table-title">{row.title}</div>
                      <div className="gl-subline">
                        {!split && (
                          <span className="@min-[600px]/rail-page:hidden">
                            <IssueState item={row} />
                          </span>
                        )}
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
                        {!split && (
                          <time className="@min-[780px]/rail-page:hidden">{formatRelativeDate(row.updated, "en")}</time>
                        )}
                      </div>
                    </div>
                    {!split && (
                      <>
                        <GitLabPeople item={row} users={row.assignees} />
                        <time className="text-xs text-muted-foreground" dateTime={row.updated}>
                          {formatRelativeDate(row.updated, "en")}
                        </time>
                        <IssueActions item={row} workspace={workspace} />
                      </>
                    )}
                  </div>
                );
              }}
            </TaskRows>
          )}
        </RailPageScroll>
      </div>
      {split && item && (
        <IssueDialog
          key={item.url}
          item={item}
          accountId={accountId}
          spaceId={spaceId}
          workspace={attached(item)}
          inline
        />
      )}
    </div>
  );
}
