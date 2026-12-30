import { SkeletonRows, SkeletonText } from "../../../shared/ui/skeleton";
import { Fragment, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, Clock, Copy, ExternalLink, MessageSquare, Pencil, X } from "lucide-react";
import type { Thread } from "../../../entities/session/model/types";
import { msg } from "../../../shared/i18n/use-translate";
import { Button } from "../../../shared/ui/button";
import { RefreshButton } from "../../../shared/ui/refresh-icon";
import { Hint } from "../../../shared/ui/Hint";
import { ToggleGroup, ToggleGroupItem } from "../../../shared/ui/toggle-group";
import { browse } from "../data";
import { FindMergeRequests } from "../gitlab/FindMergeRequests";
import { LinkedReview } from "../LinkedReview";
import { jiraApi } from "./api";
import { errorText, useJiraIssue, type JiraIssueTarget } from "./issue-data";
import { EpicChip, IssueTypeIcon, Person, PriorityIcon } from "./JiraBits";
import type { JiraIssueActions } from "./JiraBoard";
import { AssigneePicker, CommentForm, copyWithToast, IssueAttachments, IssueChats, IssueComments, IssueLoadError, NotSet, PriorityPicker } from "./JiraIssueParts";
import type { JiraMove } from "./JiraMove";
import { JiraStatusMenu } from "./JiraStatusMenu";
import { IssueDescription } from "./JiraDescription";
import { JiraFields } from "./JiraFields";
import type { JiraLinkedWorkspace } from "./JiraWorkspaceLinks";
import { daysSince } from "./helpers";
import { formatDay, formatDuration, formatWeekday } from "./time";
import type { WorkEntry } from "./JiraWorkDialog";
import type { JiraIssue } from "./types";

type Tab = "issue" | "comments" | "time";

export function JiraIssuePanel({ target, initial, chats, reviews, move, actions, onEntry, onClose }: {
  target: JiraIssueTarget;
  initial?: JiraIssue;
  chats: readonly Thread[];
  reviews: readonly JiraLinkedWorkspace[];
  move: JiraMove;
  actions: JiraIssueActions;
  onEntry: (entry: WorkEntry) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<Tab>("issue");
  const [editing, setEditing] = useState(false);
  const [empty, showEmpty] = useState(false);
  const { issue, detail, comments, pendingField, mutate } = useJiraIssue(target, initial);
  const worklogs = useQuery({
    queryKey: ["jira-issue-worklogs", target.siteId ?? "", target.key],
    enabled: tab === "time",
    staleTime: 15_000,
    queryFn: ({ signal }) => jiraApi.issueWorklogs(target.siteId ?? "", target.key, signal),
  });
  const total = (worklogs.data ?? []).reduce((sum, entry) => sum + entry.seconds, 0);
  if (!issue)
    return (
      <aside aria-label={msg("Jira issue")} className="jira-panel">
        <header><span className="flex-1">{target.key}</span><Button variant="ghost-muted" size="icon-xs" aria-label={msg("Close")} onClick={onClose}><X /></Button></header>
        {detail.error
          ? <p className="p-4 text-ui text-destructive" role="alert">{errorText(detail.error)}</p>
          : <SkeletonText lines={8} className="p-4" />}
        {detail.error && <div className="px-4"><RefreshButton variant="outline" size="xs" onRefresh={() => detail.refetch()}>{msg("Retry")}</RefreshButton></div>}
      </aside>
    );
  const optional: [string, ReactNode][] = [
    [msg("Epic"), issue.epic && <EpicChip epic={issue.epic} />],
    [msg("Components"), issue.components?.join(", ")],
    [msg("Labels"), issue.labels.length > 0 && issue.labels.map((label) => <span key={label} className="jira-label">{label}</span>)],
    [msg("Version"), issue.fixVersions?.join(", ")],
  ];
  const missing = optional.filter(([, value]) => !value).length;
  const days = daysSince(issue.statusSince ?? initial?.statusSince);
  return (
    <aside aria-label={msg("Jira issue")} className="jira-panel">
      <header>
        <IssueTypeIcon name={issue.issueType.name} subtask={issue.issueType.subtask} />
        <Hint label={msg("Open full view")}>
          <button type="button" className="jira-key" aria-label={msg("Open {{key}}", { key: issue.key })} onClick={() => actions.open(issue)}>{issue.key}</button>
        </Hint>
        <Hint label={msg("Copy key")}>
          <Button variant="ghost-muted" size="icon-xs" aria-label={msg("Copy key")} onClick={() => void copyWithToast(issue.key, msg("Key copied"))}><Copy /></Button>
        </Hint>
        <span className="flex-1" />
        <FindMergeRequests issue={issue} />
        <Hint label={msg("Open in Jira")}>
          <Button variant="ghost-muted" size="icon-xs" aria-label={msg("Open in Jira")} onClick={() => void browse(issue.url)}><ExternalLink /></Button>
        </Hint>
        <Hint label={msg("Edit Jira fields")}>
          <Button variant="ghost-muted" size="icon-xs" aria-label={msg("Edit Jira fields")} disabled={!detail.data || !!pendingField} onClick={() => setEditing(true)}><Pencil /></Button>
        </Hint>
        <Button variant="ghost-muted" size="icon-xs" aria-label={msg("Close Jira issue preview")} onClick={onClose}><X /></Button>
      </header>
      <h2>{issue.title}</h2>
      <div className="flex flex-wrap gap-1.5 px-4 pb-3">
        <JiraStatusMenu issue={issue} move={move} large />
        <Button size="toolbar" onClick={() => actions.chat(issue)}><MessageSquare />{msg("Start chat")}</Button>
        <Button size="toolbar" variant="outline" onClick={() => actions.log(issue)}><Clock />{msg("Log time")}</Button>
      </div>
      <div className="h-9 shrink-0 border-b border-border px-4">
        <ToggleGroup type="single" variant="underline" size="sm" value={tab} aria-label={msg("Issue sections")} onValueChange={(value) => value && setTab(value as Tab)}>
          <ToggleGroupItem value="issue">{msg("Issue")}</ToggleGroupItem>
          <ToggleGroupItem value="comments">{msg("Comments")}{!!comments.data?.length && <span className="text-2xs text-muted-foreground">{comments.data.length}</span>}</ToggleGroupItem>
          <ToggleGroupItem value="time">{msg("Time")}{!!issue.timeSpentSeconds && <span className="text-2xs text-muted-foreground">{formatDuration(issue.timeSpentSeconds)}</span>}</ToggleGroupItem>
        </ToggleGroup>
      </div>
      <div className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {tab === "issue" && (
          <>
            <IssueLoadError error={detail.error} onRetry={() => detail.refetch()} />
            <section className="jira-section"><h3>{msg("Description")}</h3><IssueDescription key={issue.key} issue={issue} loading={!detail.data} busy={!!pendingField} mutate={mutate} /></section>
            <IssueAttachments issue={issue} />
            {chats.length > 0 && <section className="jira-section"><h3>{msg("Chats")}</h3><IssueChats chats={chats} /></section>}
            <section className="jira-section">
              <h3>{msg("Details")}</h3>
              <dl className="jira-details">
                <dt>{msg("Assignee")}</dt>
                <dd>
                  <AssigneePicker issue={issue} disabled={!detail.data || !!pendingField} mutate={mutate}>
                    <button type="button" className="jira-edit" aria-label={msg("Change assignee")}>
                      {issue.assignee ? <Person user={issue.assignee} siteId={issue.siteId} /> : msg("Unassigned")}<ChevronDown />
                    </button>
                  </AssigneePicker>
                </dd>
                <dt>{msg("Priority")}</dt>
                <dd>
                  <PriorityPicker issue={issue} disabled={!detail.data || !!pendingField} mutate={mutate}>
                    <button type="button" className="jira-edit" aria-label={msg("Change priority")}>
                      <PriorityIcon name={issue.priority?.name} />{issue.priority?.name ?? msg("No priority")}<ChevronDown />
                    </button>
                  </PriorityPicker>
                </dd>
                {optional.map(([label, value]) => (value || empty) && <Fragment key={label}><dt>{label}</dt><dd>{value || <NotSet />}</dd></Fragment>)}
                {issue.parent && <><dt>{msg("Parent")}</dt><dd>{issue.parent.key} · {issue.parent.title}</dd></>}
                {issue.sprint && <><dt>{msg("Sprint")}</dt><dd>{issue.sprint}</dd></>}
                {issue.storyPoints != null && <><dt>{msg("Story points")}</dt><dd>{issue.storyPoints}</dd></>}
                {days > 0 && <><dt>{msg("Status")}</dt><dd>{msg("{{count}} days in this status", { count: days, defaultValue_one: "{{count}} day in this status" })}</dd></>}
                {issue.reporter && <><dt>{msg("Reporter")}</dt><dd>{issue.reporter.displayName}</dd></>}
                {reviews.length > 0 && <><dt>{msg("Linked reviews")}</dt><dd className="flex flex-wrap gap-1">{reviews.map((workspace) => <LinkedReview key={workspace.id} workspace={workspace} />)}</dd></>}
              </dl>
              {missing > 0 && (
                <button type="button" className="jira-empty-fields" aria-expanded={empty} onClick={() => showEmpty(!empty)}>
                  <ChevronDown />{msg("Empty fields")} {missing}
                </button>
              )}
            </section>
          </>
        )}
        {tab === "comments" && <IssueComments comments={comments.data ?? []} issueKey={issue.key} attachments={issue.attachments ?? []} siteId={issue.siteId} error={comments.error} loading={comments.isFetching} onRetry={() => comments.refetch()} />}
        {tab === "time" && (
          <>
            {worklogs.error ? <IssueLoadError error={worklogs.error} onRetry={() => worklogs.refetch()} />
              : !worklogs.data ? <SkeletonRows rows={4} trailing />
              : <p className="mb-2 text-ui text-muted-foreground"><b className="font-semibold text-foreground">{formatDuration(total)}</b> {msg("logged by you")}</p>}
            <div className="-mx-2 grid">
              {worklogs.data?.map((entry) => (
                <button key={entry.id} type="button" className="jira-row" onClick={() => onEntry({ ...entry, title: issue.title })}>
                  <small className="w-16 shrink-0 text-left tabular-nums">{formatWeekday(entry.date)} {formatDay(entry.date)}</small>
                  <span className="min-w-0 flex-1 truncate">{entry.comment || msg("No description")}</span>
                  <b className="font-medium tabular-nums">{formatDuration(entry.seconds)}</b>
                </button>
              ))}
            </div>
          </>
        )}
      </div>
      {tab === "comments" && <footer className="border-t border-border px-4 py-2.5"><CommentForm key={issue.key} issue={issue} /></footer>}
      {editing && detail.data && <JiraFields issue={detail.data} mutate={mutate} close={() => setEditing(false)} busy={!!pendingField} />}
    </aside>
  );
}
