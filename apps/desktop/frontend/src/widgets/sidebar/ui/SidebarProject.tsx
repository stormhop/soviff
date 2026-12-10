import { msg } from "../../../shared/i18n/use-translate";
import { useState } from "react";
import { ChevronDown, EyeOff, FolderTree, MoreHorizontal, Plus, Shapes, SlidersHorizontal, Trash2 } from "lucide-react";
import type { Project } from "../../../entities/workspace/model/generated-workspace";
import { useRouterStore } from "../../../shared/router/hash-router";
import { updateProject } from "../../../shared/api/workspaces";
import { openNewWorkspace } from "../../../shared/commands/new-workspace";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
} from "../../../shared/ui/dropdown-menu";
import { reportError } from "./WorkspaceMenu";
import { SidebarStatus } from "./SidebarStatus";
import { ProjectBadge } from "../../../entities/project/ui/ProjectBadge";
import { confirmProjectRemoval, ProjectGroupDialog, projectGroups } from "./ProjectGroupDialog";


export function SidebarProject({
  project,
  projects,
  collapsed,
  count,
  status,
  toggle,
  hide,
  canCreate,
}: {
  project: Project;
  projects: Project[];
  collapsed: boolean;
  count: number;
  status?: string;
  toggle: () => void;
  hide: () => void;
  canCreate: boolean;
}) {
  const [menu, setMenu] = useState(false);
  const [groupForm, setGroupForm] = useState(false);
  const groups = menu ? projectGroups(projects) : new Map<string, string>();
  const settings = (target?: string) =>
    useRouterStore.getState().navigate({ screen: "settings", settingsSection: `repo-${project.id}`, target });
  const group = (id: string, name: string) =>
    updateProject(project.id, { projectGroupId: id, projectGroupName: name });
  return (
    <div
      className="ws-project group mx-2 flex h-7 items-center gap-1 rounded-md px-1.5"
      data-menu-open={menu || undefined}
      onContextMenu={(event) => {
        event.preventDefault();
        setMenu(true);
      }}
    >
      <button
        className="flex min-w-0 flex-1 cursor-grab items-center gap-1.5 text-[13px] font-semibold active:cursor-grabbing"
        aria-expanded={!collapsed}
        onClick={toggle}
      >
        <ChevronDown size={12} className={collapsed ? "-rotate-90" : ""} />
        <ProjectBadge project={project} />
        <span className="truncate">{project.displayName}</span>
      </button>
      {status && status !== "idle" && <SidebarStatus state={status} />}
      <span className="ws-project-count">{count}</span>
      {canCreate && project.kind === "git" && (
        <button aria-label={msg("Create workspace for project")} onClick={() => openNewWorkspace(project.id)}>
          <Plus size={13} />
        </button>
      )}
      <DropdownMenu open={menu} onOpenChange={setMenu}>
        <DropdownMenuTrigger asChild>
          <button aria-label={msg("Actions for ") + project.displayName}>
            <MoreHorizontal size={14} />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuItem onSelect={() => settings()}>
            <SlidersHorizontal />{msg("Project settings")}</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => settings("project-icon")}>
            <Shapes />{msg("Change project icon")}</DropdownMenuItem>
          <DropdownMenuItem onSelect={toggle}>{collapsed ? msg("Expand project") : msg("Collapse project")}</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setGroupForm(true)}>
            <FolderTree />{msg("New group from project…")}</DropdownMenuItem>
          {groups.size > 0 && (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>{msg("Move to group")}</DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                {[...groups].map(([id, name]) => (
                  <DropdownMenuItem
                    key={id}
                    disabled={project.projectGroupId === id}
                    onSelect={() => void group(id, name).catch(reportError)}
                  >
                    {name}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          )}
          {project.projectGroupId && (
            <DropdownMenuItem onSelect={() => void group("", "").catch(reportError)}>{msg("Remove from group")}</DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={hide}>
            <EyeOff />{msg("Hide from sidebar")}</DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onSelect={() => void confirmProjectRemoval(project).catch(reportError)}>
            <Trash2 />{msg("Remove project…")}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {groupForm && <ProjectGroupDialog project={project} close={() => setGroupForm(false)} />}
    </div>
  );
}
