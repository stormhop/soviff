import { ChevronRight, GitCompareArrows, Undo2 } from "lucide-react";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { ProjectBadge } from "../../entities/project/ui/ProjectBadge";
import type { Checkpoint, TranscriptThread, Turn } from "../../entities/session/model/types";
import { showRightPanel } from "../../entities/workspace/model/workspace-actions";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { msg } from "../../shared/i18n/use-translate";
import { Button } from "../../shared/ui/button";
import { DiffStat } from "../../shared/ui/DiffStat";
import { Hint } from "../../shared/ui/Hint";
import { openSidebarTab } from "../right-sidebar/tabs";
import { openWorkspace, reportError } from "../sidebar/ui/WorkspaceMenu";
import "./task-view.css";

export function TaskChanges({ thread, turn, checkpoints, onUndo }: {
  thread: TranscriptThread | null;
  turn: Turn;
  checkpoints: Checkpoint[];
  onUndo?: () => void;
}) {
  const projects = useProjectsStore((state) => state.byId);
  const workspaces = useWorkspacesStore((state) => state.byId);
  const rows = checkpoints.filter((checkpoint) => checkpoint.files?.length);
  return (
    <div className="task-changes" data-native-chat-turn-diff="true" role="group" aria-label={msg("Changes by repository")}>
      <header>
        <GitCompareArrows size={14} />
        <span>{msg("Changes by repository")}</span>
        {onUndo && <Button variant="ghost" size="xs" onClick={onUndo}><Undo2 aria-hidden />{msg("Undo turn")}</Button>}
      </header>
      {rows.map((checkpoint) => {
        const workspace = workspaces[checkpoint.workspaceId ?? ""];
        const project = workspace && projects[workspace.projectId];
        const files = checkpoint.files ?? [];
        return (
          <div key={checkpoint.id}>
            <button
              type="button"
              disabled={!workspace}
              onClick={() => {
                openWorkspace(workspace.id);
                showRightPanel("Source Control");
              }}
            >
              {project && <ProjectBadge project={project} sidebar />}
              <b>{project?.displayName ?? msg("Removed worktree")}</b>
              <small>{msg("{{count}} files", { count: files.length, defaultValue_one: "{{count}} file" })}</small>
              <DiffStat
                added={files.reduce((sum, file) => sum + (file.added || 0), 0)}
                deleted={files.reduce((sum, file) => sum + (file.deleted || 0), 0)}
                hideZero
              />
              {workspace && <ChevronRight size={14} className="shrink-0 text-muted-foreground" />}
            </button>
            {workspace && thread && (
              <Hint label={msg("Show changes of this turn")}>
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={msg("Show changes of this turn") + ": " + (project?.displayName ?? "")}
                  onClick={() => void openSidebarTab(workspace.id, "diff", "diff:turn:" + thread.id + ":" + turn.index, files[0]?.path || "Turn changes").catch(reportError)}
                >
                  <GitCompareArrows />
                </Button>
              </Hint>
            )}
          </div>
        );
      })}
    </div>
  );
}
