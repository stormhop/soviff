import { ArrowDownToLine, ArrowUpFromLine, FolderGit2, Pencil, Trash2, Undo2 } from "lucide-react";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { localCheckoutState, taskMembers } from "../../entities/work-task/model/work-tasks";
import type { Project } from "../../entities/workspace/model/generated-workspace";
import { returnMainFolders } from "../../features/work-task/local-checkout";
import { openTaskDialog } from "../../features/work-task/task-dialogs";
import { localIds } from "../../features/work-task/TaskDialogs";
import { msg } from "../../shared/i18n/use-translate";
import { DropdownMenuItem, DropdownMenuSeparator } from "../../shared/ui/dropdown-menu";

export function TaskMenuItems({ task }: { task: Project }) {
  const projects = useProjectsStore((state) => state.byId);
  const members = taskMembers(task.id);
  const ids = localIds(members);
  const opened = members.filter((member) => localCheckoutState(member, projects[member.projectId])).map((member) => member.projectId);
  return (
    <>
      <DropdownMenuItem onSelect={() => openTaskDialog({ kind: "rename", taskId: task.id })}><Pencil />{msg("Rename task")}</DropdownMenuItem>
      <DropdownMenuItem onSelect={() => openTaskDialog({ kind: "add", taskId: task.id })}><FolderGit2 />{msg("Add repository…")}</DropdownMenuItem>
      {ids.length > 0 && (
        <DropdownMenuItem onSelect={() => openTaskDialog({ kind: "publish", taskId: task.id })}><ArrowUpFromLine />{msg("Commit and push everything…")}</DropdownMenuItem>
      )}
      {ids.length > 0 && (
        <DropdownMenuItem onSelect={() => openTaskDialog({ kind: "local", ids })}><ArrowDownToLine />{msg("Open everything locally…")}</DropdownMenuItem>
      )}
      {opened.length > 0 && (
        <DropdownMenuItem onSelect={() => void returnMainFolders(opened)}><Undo2 />{msg("Return the main folders")}</DropdownMenuItem>
      )}
      <DropdownMenuSeparator />
      <DropdownMenuItem variant="destructive" onSelect={() => openTaskDialog({ kind: "delete", taskId: task.id })}><Trash2 />{msg("Delete task…")}</DropdownMenuItem>
    </>
  );
}
