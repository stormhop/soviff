import { useState } from "react";
import { GitPullRequest } from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "../../shared/ui/dialog";
import { Button } from "../../shared/ui/button";
import { useRouterStore } from "../../shared/router/hash-router";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { spaceAccount, useSpaces } from "../../entities/space/model/spaces";
import { useHostedAccounts } from "./HostedAccounts";
import { ReviewPanel } from "./ReviewInbox";
import { startTaskWorkspace } from "./data";
import type { JiraLinkedWorkspace } from "./jira/JiraWorkspaceLinks";

export function LinkedReview({ workspace }: { workspace: JiraLinkedWorkspace }) {
  const [open, show] = useState(false);
  const { data } = useHostedAccounts();
  const spaceId = useProjectsStore((s) => s.byId[workspace.projectId ?? ""]?.spaceId);
  const space = useSpaces().find((item) => item.id === spaceId);
  const review = workspace.review;
  if (!review?.url) return null;
  const lab = review.provider === "GitLab";
  const id = (lab ? "!" : "#") + review.number;
  if (!URL.canParse(review.url)) return null;
  const url = new URL(review.url);
  const repo = url.pathname.slice(1).split(lab ? "/-/merge_requests/" : "/pull/")[0];
  const active = spaceAccount(data, space, review.provider);
  const host = data?.accounts.find((x) => x.id === active)?.host ?? review.provider.toLowerCase() + ".com";
  if (host !== url.host) return null;
  const title = workspace.displayName ?? workspace.branch ?? repo;
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => show(true)}>
        <GitPullRequest />
        {review.provider} {id}
      </Button>
      {open && (
        <Dialog open onOpenChange={show}>
          <DialogContent className="flex h-[84vh] flex-col overflow-hidden pt-9 sm:max-w-5xl">
            <DialogTitle className="sr-only">{title}</DialogTitle>
            <ReviewPanel
              provider={review.provider}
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
              openWorkspace={(workspaceId) =>
                useRouterStore.getState().navigate({ screen: "workspaces", workspaceId })
              }
            />
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
