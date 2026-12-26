import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, FolderOpen, GitBranch, GitFork, GitPullRequest } from "lucide-react";
import { activeSpaceId } from "../../entities/space/model/spaces";
import { showAdmission } from "../../pages/onboarding/admission";
import { useNewWorkspaceDialog, type MergeWorkspaceSource } from "../../shared/commands/new-workspace";
import { msg } from "../../shared/i18n/use-translate";
import { Button } from "../../shared/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogTitle } from "../../shared/ui/dialog";

export function MergeWorktreeSource({
  review,
  branch,
  existing,
  localRevision,
  needsFetch,
}: {
  review: MergeWorkspaceSource;
  branch: string;
  existing?: boolean;
  localRevision?: string;
  needsFetch?: boolean;
}) {
  const differs = existing && localRevision && review.headSha && localRevision !== review.headSha;
  return (
    <div className="nw-review">
      <div className="flex items-center gap-2 text-muted-foreground">
        <GitPullRequest className="size-4 shrink-0" />
        <span className="min-w-0 break-all">
          {review.repo} !{review.number}
        </span>
      </div>
      <strong className="break-words text-sm font-medium">{review.title}</strong>
      <div className="flex flex-wrap items-center gap-1.5">
        <GitBranch className="size-3.5" />
        <code>{review.sourceBranch}</code>
        {review.targetBranch && (
          <>
            <ArrowRight className="size-3.5" />
            <code>{review.targetBranch}</code>
          </>
        )}
        {review.headSha && <code className="ml-auto">{review.headSha.slice(0, 8)}</code>}
      </div>
      {review.sourceBranch !== branch && (
        <span>
          {msg("Local branch")} <code>{branch}</code>
        </span>
      )}
      {needsFetch && (
        <span className="text-muted-foreground">
          {msg("Soviff will fetch this revision from origin when you create the workspace.")}
        </span>
      )}
      {differs && (
        <span className="text-muted-foreground">
          {msg("The local branch is at {{sha}}. Its commits will be kept.", { sha: localRevision.slice(0, 8) })}
        </span>
      )}
    </div>
  );
}

export function MissingReviewProject({ review }: { review: MergeWorkspaceSource }) {
  const client = useQueryClient();
  const close = () => useNewWorkspaceDialog.setState({ open: false });
  const url = useNewWorkspaceDialog.getState().initialValue;
  const remote =
    URL.canParse(url) && new URL(url).protocol === "https:" && review.repo
      ? new URL(url).origin + "/" + review.repo + ".git"
      : undefined;
  function connect(method: "existing" | "clone") {
    close();
    showAdmission(
      method,
      async (project) => {
        if (project.kind !== "git" || project.hiddenAt || project.pathUnavailable)
          throw new Error(msg("Select a Git project"));
        if (activeSpaceId() && project.spaceId !== activeSpaceId())
          throw new Error(msg("Project does not belong to the selected space"));
        await client.invalidateQueries({ queryKey: ["review-inbox", "queue"] });
        if (useNewWorkspaceDialog.getState().mergeRequest === review)
          useNewWorkspaceDialog.setState({ open: true, projectId: project.id });
      },
      undefined,
      method === "clone" ? remote : undefined,
    );
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent size="form" showCloseButton aria-describedby={undefined}>
        <DialogTitle>{msg("Add the merge request repository")}</DialogTitle>
        <DialogBody className="grid gap-3">
          <div className="break-all font-mono text-ui">
            {review.repo} !{review.number}
          </div>
          <p className="text-ui text-muted-foreground">
            {msg("Open a local checkout or clone this repository before creating a workspace for the merge request.")}
          </p>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => connect("existing")}>
            <FolderOpen />
            {msg("Open local repository")}
          </Button>
          {remote && (
            <Button onClick={() => connect("clone")}>
              <GitFork />
              {msg("Clone from URL")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
