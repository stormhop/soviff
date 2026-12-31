import { useState } from "react";
import { ArrowDownToLine, GitBranch, Trash2 } from "lucide-react";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { localCheckoutState, memberUsable } from "../../entities/work-task/model/work-tasks";
import type { Workspace } from "../../entities/workspace/model/generated-workspace";
import { openWorktreeLocally, returnMainFolders } from "../../features/work-task/local-checkout";
import { openTaskDialog } from "../../features/work-task/task-dialogs";
import { msg } from "../../shared/i18n/use-translate";
import { Button } from "../../shared/ui/button";
import { Hint } from "../../shared/ui/Hint";
import "./task-view.css";

export function WorktreeBar({ workspace }: { workspace: Workspace }) {
  const project = useProjectsStore((state) => state.byId[workspace.projectId]);
  const [busy, setBusy] = useState(false);
  if (!project || project.kind !== "git") return null;
  const local = project.localCheckout;
  const state = localCheckoutState(workspace, project);
  const run = (action: () => Promise<void>) => {
    setBusy(true);
    void action().finally(() => setBusy(false));
  };
  const back = local && (
    <Button size="xs" variant="outline" disabled={busy} onClick={() => run(() => returnMainFolders([project.id]))}>
      {local.previousBranch ? msg("Return {{branch}}", { branch: local.previousBranch }) : msg("Return as it was")}
    </Button>
  );
  if (workspace.isMain) {
    if (!local) return null;
    return (
      <div className="worktree-bar" data-local role="status">
        <span><ArrowDownToLine size={14} />{msg("A commit from worktree {{branch}} is open here. Commit there, not here.", { branch: local.branch })}</span>
        {back}
      </div>
    );
  }
  if (workspace.kind !== "worktree" || workspace.isArchived) return null;
  return (
    <div className="worktree-bar" data-local={!!state || undefined}>
      <span>
        {state ? <ArrowDownToLine size={14} /> : <GitBranch size={14} />}
        <span className="truncate">{state ? (state.stale ? msg("New commits in the worktree") : msg("Open locally")) : msg("Worktree")}</span>
      </span>
      {state?.stale && <Button size="xs" disabled={busy} onClick={() => run(() => openWorktreeLocally(workspace.id))}>{msg("Update")}</Button>}
      {state ? back : (
        <Hint label={msg("Open the latest commit of this branch in the main folder")}>
          <Button size="xs" variant="outline" disabled={busy || !memberUsable(workspace)} onClick={() => run(() => openWorktreeLocally(workspace.id))}>
            <ArrowDownToLine />{msg("Open in main folder")}
          </Button>
        </Hint>
      )}
      <Hint label={msg("Delete worktree…")}>
        <Button size="icon-xs" variant="ghost-muted" aria-label={msg("Delete worktree…")} onClick={() => openTaskDialog({ kind: "worktree", workspaceId: workspace.id })}>
          <Trash2 />
        </Button>
      </Hint>
    </div>
  );
}
