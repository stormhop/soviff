import { FolderSearch, FolderX, Trash2 } from "lucide-react";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { requestProjectLocate } from "../../features/project-location/ProjectFolderLocator";
import { msg } from "../../shared/i18n/use-translate";
import { Button } from "../../shared/ui/button";
import { confirmProjectRemoval } from "../sidebar/ui/ProjectGroupDialog";
import { reportError } from "../sidebar/ui/WorkspaceMenu";

export function UnavailableFolder({ projectId, path }: { projectId: string; path: string }) {
  const project = useProjectsStore((state) => state.byId[projectId]);
  return (
    <div role="status" className="flex h-full min-h-0 w-full flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
      <FolderX size={28} className="text-muted-foreground" aria-hidden="true" />
      <p className="text-ui font-medium">{msg("Folder unavailable")}</p>
      <p className="max-w-md font-mono text-xs [overflow-wrap:anywhere] text-muted-foreground select-text">{path}</p>
      <p className="max-w-md text-xs text-muted-foreground">{msg("It was moved, deleted or is on a disconnected drive. Chat history is still available.")}</p>
      {project?.pathUnavailable && (
        <div className="flex flex-wrap justify-center gap-2">
          <Button size="sm" onClick={() => requestProjectLocate(projectId)}>
            <FolderSearch />{msg("Locate project folder")}
          </Button>
          <Button size="sm" variant="outline" onClick={() => void confirmProjectRemoval(project).catch(reportError)}>
            <Trash2 />{msg("Remove project…")}
          </Button>
        </div>
      )}
    </div>
  );
}
