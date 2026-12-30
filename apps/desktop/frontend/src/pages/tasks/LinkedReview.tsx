import { EnglishUI } from "../../shared/i18n/use-translate";
import { useState } from "react";
import { GitPullRequest } from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "../../shared/ui/dialog";
import { Button } from "../../shared/ui/button";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { spaceAccount, useSpaces } from "../../entities/space/model/spaces";
import { useConnections, type Service } from "../../features/spaces/connections";
import { ReviewPanel, type ReviewPanelProps } from "./ReviewInbox";
import type { JiraLinkedWorkspace } from "./jira/JiraWorkspaceLinks";

export function ReviewDialog({ close, ...props }: ReviewPanelProps & { close: () => void }) {
  return (
    <EnglishUI value><Dialog
      open
      onOpenChange={(value) => {
        if (!value) close();
      }}
    >
      <DialogContent
        className="review-dialog flex h-[min(92vh,1120px)] flex-col overflow-hidden p-0 sm:max-w-[min(1280px,94vw)]"
        aria-describedby={undefined}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.target as HTMLElement).focus();
        }}
      >
        <DialogTitle className="sr-only">{props.item.title}</DialogTitle>
        <ReviewPanel {...props} onOpenChat={close} />
      </DialogContent>
    </Dialog></EnglishUI>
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
          attached={() => ({ id: workspace.id, label: title })}
        />
      )}
    </>
  );
}
