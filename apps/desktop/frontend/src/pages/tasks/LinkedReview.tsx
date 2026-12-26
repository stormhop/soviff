import { useState } from "react";
import { GitPullRequest } from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "../../shared/ui/dialog";
import { Button } from "../../shared/ui/button";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { spaceAccount, useSpaces } from "../../entities/space/model/spaces";
import { useConnections, type Service } from "../../features/spaces/connections";
import { ReviewPanel, type ReviewPanelProps } from "./ReviewInbox";
import { openTaskWorkspace, startTaskWorkspace } from "./data";
import type { JiraLinkedWorkspace } from "./jira/JiraWorkspaceLinks";

export function ReviewDialog({ close, ...props }: ReviewPanelProps & { close: () => void }) {
  return (
    <Dialog
      open
      onOpenChange={(value) => {
        if (!value) close();
      }}
    >
      <DialogContent className="flex h-[84vh] flex-col overflow-hidden pt-9 sm:max-w-5xl" aria-describedby={undefined}>
        <DialogTitle className="sr-only">{props.item.title}</DialogTitle>
        <ReviewPanel
          {...props}
          onOpenChat={close}
          openWorkspace={(id, task) => {
            close();
            props.openWorkspace(id, task);
          }}
          start={(task) => {
            close();
            props.start(task);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

export function LinkedReview({ workspace }: { workspace: JiraLinkedWorkspace }) {
  const [open, show] = useState(false);
  const { of } = useConnections();
  const spaceId = useProjectsStore((s) => s.byId[workspace.projectId ?? ""]?.spaceId);
  const space = useSpaces().find((item) => item.id === spaceId);
  const review = workspace.review;
  if (!review?.url) return null;
  const lab = review.provider === "GitLab";
  const id = (lab ? "!" : "#") + review.number;
  if (!URL.canParse(review.url)) return null;
  const url = new URL(review.url);
  const repo = url.pathname.slice(1).split(lab ? "/-/merge_requests/" : "/pull/")[0];
  const active = spaceAccount(space, review.provider);
  if (of(space, review.provider as Service)?.host !== url.host) return null;
  const title = workspace.displayName ?? workspace.branch ?? repo;
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => show(true)}>
        <GitPullRequest />
        {review.provider} {id}
      </Button>
      {open && (
        <ReviewDialog
          provider={review.provider}
          spaceId={space?.id}
          close={() => show(false)}
          accountId={active}
          item={{
            ...review,
            projectId: workspace.projectId ?? "",
            repo,
            title,
            id,
            kind: lab ? "MR" : "PR",
            branch: workspace.branch,
            body: "",
            updated: "",
            labels: [],
            assignees: [],
          }}
          start={startTaskWorkspace}
          attached={() => ({ id: workspace.id, label: title })}
          openWorkspace={openTaskWorkspace}
        />
      )}
    </>
  );
}
