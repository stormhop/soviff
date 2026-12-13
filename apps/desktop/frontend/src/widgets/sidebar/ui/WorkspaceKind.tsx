import { House } from "lucide-react";
import type { Workspace } from "../../../entities/workspace/model/generated-workspace";
import { msg } from "../../../shared/i18n/use-translate";

export function WorkspaceKind({ workspace }: { workspace: Workspace }) {
  if (workspace.isMain) {
    return <House size={13} className="shrink-0 text-muted-foreground" role="img" aria-label={msg("main folder")} />;
  }
  const worktree = workspace.kind === "worktree";
  return <span className="ws-kind" data-worktree={worktree || undefined}>{worktree ? msg("worktree") : msg("Folder")}</span>;
}
