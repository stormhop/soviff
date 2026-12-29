import { useState } from "react";
import { cliAccount, spaceAccount, useSpaces } from "../../entities/space/model/spaces";
import { reportError, type Activity } from "../../shared/api/activity";
import { msg } from "../../shared/i18n/use-translate";
import { Button } from "../../shared/ui/button";
import { Dialog, DialogContent, DialogTitle } from "../../shared/ui/dialog";
import { browse } from "../tasks/data";
import { GitLabMedia } from "../tasks/gitlab/media";
import { LinkedJiraIssue } from "../tasks/LinkedJiraIssue";
import { ReviewDialog } from "../tasks/LinkedReview";
import { TaskSpace, useAttachedWorkspace } from "../tasks/use-task-workspaces";
import { closeServiceEvent, serviceTask } from "./open-service-event";
import "../tasks/tasks.css";
import "../tasks/gitlab/gitlab.css";
import "../tasks/jira/jira.css";

function EventPreview({ event }: { event: Activity }) {
  const { service, item = "", url = "", spaceId = "", accountId = "" } = event;
  const space = useSpaces().find((s) => s.id === spaceId);
  const [linked, link] = useState("");
  const attached = useAttachedWorkspace();
  const authorized = service && space?.accounts?.[service] === accountId;
  const jira = spaceAccount(space, "Jira");
  if (authorized && service === "Jira" && item)
    return <LinkedJiraIssue issueKey={item} siteId={accountId} close={closeServiceEvent} />;
  const task = serviceTask(event);
  if (!authorized || !task || task.kind === "Issue") {
    return (
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) closeServiceEvent();
        }}
      >
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>{event.title}</DialogTitle>
          <p className="text-ui break-words">{event.body}</p>
          {!authorized && <p role="alert">{msg("The account of this space has changed")}</p>}
          {url && <Button onClick={() => void browse(url).catch(reportError)}>{msg("Open in browser")}</Button>}
        </DialogContent>
      </Dialog>
    );
  }
  const account = accountId === cliAccount ? "" : accountId;
  return (
    <GitLabMedia value={{ accountId: account, spaceId, projectId: task.projectId, repo: task.repo }}>
      <ReviewDialog
        provider={service}
        eventURL={url}
        spaceId={spaceId}
        accountId={account}
        item={task}
        close={closeServiceEvent}
        attached={attached}
        openJira={jira ? link : undefined}
      />
      {linked && <LinkedJiraIssue issueKey={linked} siteId={jira} close={() => link("")} />}
    </GitLabMedia>
  );
}

export default function ServiceEventDialog({ event }: { event: Activity }) {
  return (
    <TaskSpace value={event.spaceId}>
      <EventPreview event={event} />
    </TaskSpace>
  );
}
