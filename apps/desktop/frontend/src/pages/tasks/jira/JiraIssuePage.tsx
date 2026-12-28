import { Bone, SkeletonText } from "../../../shared/ui/skeleton";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronLeft, Clock, Copy, ExternalLink, MessageSquare, Pencil } from "lucide-react";
import type { Thread } from "../../../entities/session/model/types";
import { currentLanguage } from "../../../shared/i18n/language";
import { msg } from "../../../shared/i18n/use-translate";
import { Button } from "../../../shared/ui/button";
import { Hint } from "../../../shared/ui/Hint";
import { browse } from "../data";
import { FindMergeRequests } from "../gitlab/FindMergeRequests";
import { LinkedReview } from "../LinkedReview";
import { TaskEmpty } from "../TaskEmpty";
import { formatRelativeDate } from "./helpers";
import { errorText, useJiraIssue, type JiraIssueTarget } from "./issue-data";
import { EpicChip, IssueTypeIcon, Person, PriorityIcon } from "./JiraBits";
import type { JiraIssueActions } from "./JiraBoard";
import { IssueDescription } from "./JiraDescription";
import { JiraFields } from "./JiraFields";
import { AssigneePicker, CommentForm, copyWithToast, IssueAttachments, IssueChats, IssueComments, IssueLoadError, NotSet, PriorityPicker } from "./JiraIssueParts";
import type { JiraMove } from "./JiraMove";
import { JiraStatusMenu } from "./JiraStatusMenu";
import type { JiraLinkedWorkspace } from "./JiraWorkspaceLinks";
import { formatDuration } from "./time";
import type { JiraIssue } from "./types";

function Section({ title, count, divided, children }: { title: string; count?: number; divided?: boolean; children: React.ReactNode }) {
  const [visible, setVisible] = useState(true);
  return (
    <section className="jira-section" data-divided={divided || undefined} aria-label={title}>
      <h3><button type="button" className="jira-section-toggle" aria-expanded={visible} onClick={() => setVisible(!visible)}>
        <ChevronDown />{title}{!!count && <small>{count}</small>}
      </button></h3>
      <div hidden={!visible}>{children}</div>
    </section>
  );
}

function TimeBar({ label, seconds, max, tone }: { label: string; seconds?: number; max: number; tone: string }) {
  return (
    <div className="jira-time-bar">
      <span className="text-muted-foreground">{label}</span>
      <span className="jira-meter" aria-hidden="true"><i data-tone={tone} style={{ width: (max ? Math.min(100, ((seconds ?? 0) / max) * 100) : 0) + "%" }} /></span>
      <span className="tabular-nums">{seconds === undefined ? msg("None") : formatDuration(seconds, 8)}</span>
    </div>
  );
}

export function JiraIssuePage({ target, initial, chats, reviews, move, actions, backLabel, onBack }: {
  target: JiraIssueTarget;
  initial?: JiraIssue;
  chats: readonly Thread[];
  reviews: readonly JiraLinkedWorkspace[];
  move: JiraMove;
  actions: JiraIssueActions;
  backLabel: string;
  onBack: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const { issue, detail, comments, pendingField, mutate } = useJiraIssue(target, initial);
  useEffect(() => root.current?.focus({ preventScroll: true }), []);
  const back = <Button variant="ghost-muted" size="xs" onClick={onBack}><ChevronLeft />{backLabel}</Button>;
  if (!issue)
    return (
      <div className="jira-full scrollbar-sleek" ref={root} tabIndex={-1}>
        <div className="p-3">{back}</div>
        {detail.error
          ? <TaskEmpty kind="error" title={msg("Could not load {{key}}", { key: target.key })} description={errorText(detail.error)} action={msg("Retry")} onAction={() => void detail.refetch()} />
          : <div className="jira-page-body"><Bone className="loading-cue mb-5 h-5 w-1/2" /><SkeletonText lines={8} /></div>}
      </div>
    );
  const spent = issue.timeSpentSeconds;
  const left = issue.remainingEstimateSeconds;
  const max = Math.max(issue.originalEstimateSeconds ?? 0, (spent ?? 0) + (left ?? 0));
  const waiting = <Bone className="loading-cue mt-1 h-3 w-16" />;
  const created = Date.parse(issue.createdAt);
  return (
    <div className="jira-full scrollbar-sleek" ref={root} tabIndex={-1}>
      {editing && detail.data && <JiraFields issue={detail.data} mutate={mutate} close={() => setEditing(false)} busy={!!pendingField} />}
      <article className="jira-page-body">
        <div className="-ml-2 flex items-center gap-1 text-ui">
          {back}
          <span className="truncate text-muted-foreground">{issue.project.name || issue.project.key}</span>
          <span className="text-muted-foreground">/</span>
          <IssueTypeIcon name={issue.issueType.name} subtask={issue.issueType.subtask} />
          <span className="font-medium text-primary">{issue.key}</span>
          <Hint label={msg("Copy key")}>
            <Button variant="ghost-muted" size="icon-xs" aria-label={msg("Copy key")} onClick={() => void copyWithToast(issue.key, msg("Key copied"))}><Copy /></Button>
          </Hint>
        </div>
        <h2>{issue.title}</h2>
        <IssueLoadError error={detail.error} onRetry={() => detail.refetch()} />
        <div className="jira-page-actions">
          <JiraStatusMenu issue={issue} move={move} large />
          <Button size="toolbar" onClick={() => actions.chat(issue)}><MessageSquare />{msg("Start chat")}</Button>
          <Button size="toolbar" variant="outline" onClick={() => actions.log(issue)}><Clock />{msg("Log time")}</Button>
          <Button size="toolbar" variant="outline" disabled={!detail.data || !!pendingField} onClick={() => setEditing(true)}><Pencil />{msg("Edit")}</Button>
          <AssigneePicker issue={issue} disabled={!detail.data || !!pendingField} mutate={mutate}>
            <Button size="toolbar" variant="outline">{msg("Assign")}</Button>
          </AssigneePicker>
          <div className="jira-review-links">
            <FindMergeRequests issue={issue} />
            <Hint label={msg("Open in Jira")}>
              <Button size="icon-toolbar" variant="ghost-muted" aria-label={msg("Open in Jira")} onClick={() => void browse(issue.url)}><ExternalLink /></Button>
            </Hint>
          </div>
        </div>
        <div className="jira-page-grid">
          <div className="min-w-0">
            <Section title={msg("Description")}>
              <IssueDescription key={issue.key} issue={issue} loading={!detail.data} busy={!!pendingField} mutate={mutate} />
            </Section>
            <IssueAttachments issue={issue} />
            <Section divided title={msg("Comments")} count={comments.data?.length}>
              <div className="grid gap-4">
                <IssueComments comments={comments.data ?? []} issueKey={issue.key} attachments={issue.attachments} siteId={issue.siteId} error={comments.error} loading={comments.isFetching} onRetry={() => comments.refetch()} />
                <CommentForm key={issue.key} issue={issue} />
              </div>
            </Section>
          </div>
          <div className="jira-properties">
            <Section title={msg("People")}>
              <dl className="jira-details">
                <dt>{msg("Assignee")}</dt><dd>
                  <AssigneePicker issue={issue} disabled={!detail.data || !!pendingField} mutate={mutate}>
                    <button className="jira-edit" type="button" aria-label={msg("Change assignee")}>
                      {issue.assignee ? <Person user={issue.assignee} siteId={issue.siteId} /> : msg("Unassigned")}<ChevronDown />
                    </button>
                  </AssigneePicker>
                </dd>
                <dt>{msg("Reporter")}</dt><dd>{issue.reporter ? <Person user={issue.reporter} siteId={issue.siteId} /> : <NotSet />}</dd>
                {!!issue.watchers && <><dt>{msg("Watchers")}</dt><dd>{issue.watchers}</dd></>}
              </dl>
            </Section>
            <Section title={msg("Issue details")}>
              <div className="jira-page-details">
                <dl className="jira-details">
                  <dt>{msg("Type")}</dt><dd className="flex items-center gap-1.5"><IssueTypeIcon name={issue.issueType.name} subtask={issue.issueType.subtask} />{issue.issueType.name}</dd>
                  <dt>{msg("Priority")}</dt>
                  <dd>
                    <PriorityPicker issue={issue} disabled={!detail.data || !!pendingField} mutate={mutate}>
                      <button type="button" className="jira-edit" aria-label={msg("Change priority")}>
                        <PriorityIcon name={issue.priority?.name} />{issue.priority?.name ?? msg("No priority")}<ChevronDown />
                      </button>
                    </PriorityPicker>
                  </dd>
                  <dt>{msg("Components")}</dt><dd>{issue.components?.join(", ") || <NotSet />}</dd>
                  <dt>{msg("Labels")}</dt><dd>{issue.labels.length ? issue.labels.map((label) => <span key={label} className="jira-label">{label}</span>) : <NotSet />}</dd>
                  {issue.sprint && <><dt>{msg("Sprint")}</dt><dd>{issue.sprint}</dd></>}
                </dl>
                <dl className="jira-details">
                  <dt>{msg("Resolution")}</dt><dd>{detail.isPending ? waiting : issue.resolution || <span className="text-muted-foreground">{msg("Unresolved")}</span>}</dd>
                  <dt>{msg("Fix versions")}</dt><dd>{issue.fixVersions?.join(", ") || <NotSet />}</dd>
                  <dt>{msg("Affects versions")}</dt><dd>{detail.isPending ? waiting : issue.affectsVersions?.join(", ") || <NotSet />}</dd>
                  <dt>{msg("Epic")}</dt><dd>{issue.epic ? <EpicChip epic={issue.epic} /> : <NotSet />}</dd>
                  {issue.parent && <><dt>{msg("Parent")}</dt><dd><button type="button" className="jira-edit" onClick={() => actions.open({ key: issue.parent!.key, siteId: issue.siteId })}>{issue.parent.key} · {issue.parent.title}</button></dd></>}
                  {issue.storyPoints != null && <><dt>{msg("Story points")}</dt><dd>{issue.storyPoints}</dd></>}
                </dl>
              </div>
            </Section>
            {chats.length > 0 && <Section title={msg("Chats")}><IssueChats chats={chats} /></Section>}
            <Section title={msg("Time tracking")}>
              <TimeBar label={msg("Estimated")} seconds={issue.originalEstimateSeconds} max={max} tone="estimate" />
              <TimeBar label={msg("Remaining")} seconds={left} max={max} tone="remaining" />
              <TimeBar label={msg("Logged")} seconds={spent} max={max} tone="spent" />
            </Section>
            <Section title={msg("Dates")}>
              <dl className="jira-details">
                <dt>{msg("Created")}</dt><dd>{Number.isNaN(created) ? <NotSet /> : new Date(created).toLocaleString(currentLanguage(), { dateStyle: "short", timeStyle: "short" })}</dd>
                <dt>{msg("Updated")}</dt><dd>{formatRelativeDate(issue.updatedAt)}</dd>
              </dl>
            </Section>
            {reviews.length > 0 && <Section title={msg("Linked reviews")}><div className="flex flex-wrap gap-1">{reviews.map((workspace) => <LinkedReview key={workspace.id} workspace={workspace} />)}</div></Section>}
          </div>
        </div>
      </article>
    </div>
  );
}
