import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Clock } from "lucide-react";
import type { Thread } from "../../../entities/session/model/types";
import { msg } from "../../../shared/i18n/use-translate";
import { Button } from "../../../shared/ui/button";
import { jiraApi } from "./api";
import { IssueTypeIcon } from "./JiraBits";
import { useJiraMove } from "./JiraMove";
import { JiraStatusMenu } from "./JiraStatusMenu";
import { openJiraIssue } from "./jira-target";
import { JiraWorkDialog } from "./JiraWorkDialog";

export function JiraChatBar({ issue: linked }: { issue: NonNullable<Thread["issue"]> }) {
  const [logging, setLogging] = useState(false);
  const move = useJiraMove();
  const siteId = linked.siteId ?? "";
  const { data: issue } = useQuery({
    queryKey: ["jira-issue-detail", siteId, linked.key],
    staleTime: 60_000,
    retry: false,
    queryFn: ({ signal }) => jiraApi.getIssue(linked.key, siteId, signal),
  });
  return (
    <div className="jira-chat-bar" role="group" aria-label={msg("Linked Jira issue")}>
      <button type="button" className="jira-chat-issue" aria-label={msg("Open {{key}}", { key: linked.key })} onClick={() => openJiraIssue(linked)}>
        <IssueTypeIcon name={issue?.issueType.name ?? linked.type} />
        <span className="shrink-0 font-medium">{linked.key}</span>
        <span className="truncate text-muted-foreground">{issue?.title ?? linked.title}</span>
      </button>
      {issue && <JiraStatusMenu issue={issue} move={move} />}
      <Button variant="outline" size="xs" onClick={() => setLogging(true)}><Clock />{msg("Log time")}</Button>
      {move.dialog}
      {logging && <JiraWorkDialog siteId={siteId} entry={{ key: linked.key, title: issue?.title ?? linked.title }} onClose={() => setLogging(false)} />}
    </div>
  );
}
