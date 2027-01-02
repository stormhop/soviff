import { useState } from "react";
import {
  Check, ChevronDown, ChevronRight, Folder, GitBranch, GitBranchPlus, House,
} from "lucide-react";
import { useProjectsStore } from "../../../entities/project/model/projects-store";
import { ProjectBadge } from "../../../entities/project/ui/ProjectBadge";
import type { Project, Workspace } from "../../../entities/workspace/model/generated-workspace";
import { useWorkspacesStore } from "../../../entities/workspace/model/workspaces-store";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import { useGitStateQuery } from "../../../shared/api/query-client";
import { openNewWorkspace } from "../../../shared/commands/new-workspace";
import { msg } from "../../../shared/i18n/use-translate";
import { useRouterStore } from "../../../shared/router/hash-router";
import { Command, CommandInput, CommandItem, CommandList, CommandEmpty } from "../../../shared/ui/command";
import { Popover, PopoverTrigger, PopoverContent } from "../../../shared/ui/popover";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator } from "../../../shared/ui/dropdown-menu";
import { Hint } from "../../../shared/ui/Hint";
import { projectWorkspaces, recentWorkspace, WorkspaceChoices } from "../../sidebar/ui/WorkspaceChoices";
import { useActiveSpace } from "../../../entities/space/model/spaces";
import { openWorkspace } from "../../sidebar/ui/WorkspaceMenu";
import { useHomeTask } from "../../../features/work-task/home-mode";
import { TabBarActions } from "./ShellChrome";

function ProjectPicker({ project }: { project: Project }) {
  const [open, setOpen] = useState(false);
  const projects = useProjectsStore((s) => s.byId);
  const ids = useProjectsStore((s) => s.ids);
  const space = useActiveSpace();
  const label = msg("Switch project");
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Hint label={label}>
        <PopoverTrigger asChild>
          <button type="button" className="workspace-project" aria-label={label}>
            <ProjectBadge project={project} compact className="ws-project-badge" />
            <span className="truncate">{project.displayName}</span>
          </button>
        </PopoverTrigger>
      </Hint>
      {open && <PopoverContent align="start" className="w-72">
        <Command density="menu" label={label} loop>
          <CommandInput aria-label={msg("Find project")} placeholder={msg("Find project")} />
          <CommandList className="scrollbar-sleek max-h-80 overscroll-none p-1">
            <CommandEmpty>{msg("No matching projects")}</CommandEmpty>
            {ids.map(id => {
              const item = projects[id];
              if (!item || item.hiddenAt || (space && id !== project.id && item.spaceId !== space.id)) return null;
              const workspace = recentWorkspace(projectWorkspaces(id));
              return <CommandItem
                key={id}
                value={id}
                keywords={[item.displayName, item.path, workspace?.branch ?? ""]}
                disabled={!workspace}
                onSelect={() => {
                  setOpen(false);
                  if (workspace && id !== project.id) openWorkspace(workspace.id);
                }}
              >
                <ProjectBadge project={item} compact />
                <span className="flex-1 truncate">{item.displayName}</span>
                {workspace?.branch && <span className="max-w-24 truncate text-2xs text-muted-foreground">{workspace.branch}</span>}
                {id === project.id && <Check size={13} />}
              </CommandItem>;
            })}
          </CommandList>
        </Command>
      </PopoverContent>}
    </Popover>
  );
}

function HomeChanges({ workspace }: { workspace: Workspace }) {
  const dockOpen = useWorkspaceStore(s => s.dockOpen);
  const { data } = useGitStateQuery(workspace.path, !dockOpen && workspace.kind !== "folder" && !!workspace.head);
  const count = !dockOpen && data ? new Set([...(data.staged ?? []), ...(data.unstaged ?? [])].map(file => file.path)).size : 0;
  if (!count) return null;
  return (
    <button type="button" className="home-changes" onClick={() => useWorkspaceStore.getState().setDockOpen(true)}>
      <GitBranch size={13} />{msg("{{count}} files", { count, defaultValue_one: "{{count}} file" })}
    </button>
  );
}

export function WorkspaceHeader({ workspace }: { workspace?: Workspace }) {
  const home = useRouterStore(s => s.route.screen === "welcome");
  const task = useHomeTask(s => home && s.mode === "task");
  return (
    <>
      <div className="workspace-header justify-end">
        {home && workspace && <span className="mr-auto flex items-center gap-2 px-2 text-ui font-medium"><House size={14} />{msg("Home")}</span>}
        {home && !task && workspace && <HomeChanges workspace={workspace} />}
      </div>
      <TabBarActions dock={home && !task && !!workspace} />
    </>
  );
}

function WorkspacePath({ workspace, project }: { workspace: Workspace; project: Project }) {
  const [choosing, setChoosing] = useState(false);
  const git = useGitStateQuery(workspace.path, workspace.kind !== "folder" && !!workspace.head);
  const branch = git.data?.branch || workspace.branch;
  const ids = useWorkspacesStore(s => s.idsByProject[workspace.projectId]);
  return (
    <div className="workspace-path">
      <ProjectPicker project={project} />
      {(project.kind === "git" || (ids?.length ?? 0) > 1) && <>
        <ChevronRight className="workspace-path-divider" size={12} />
        <DropdownMenu open={choosing} onOpenChange={setChoosing}>
          <Hint label={msg("Switch workspace") + " · " + workspace.path}>
            <DropdownMenuTrigger asChild>
              <button type="button" className="workspace-branch" aria-label={msg("Switch workspace")}>
                {project.kind === "git" ? <GitBranch size={13} /> : <Folder size={13} />}
                <span className="truncate">{branch || workspace.displayName}</span>
                <ChevronDown size={12} />
              </button>
            </DropdownMenuTrigger>
          </Hint>
          {choosing && <DropdownMenuContent align="start" className="[--menu-min-width:13rem]">
            <WorkspaceChoices workspaces={projectWorkspaces(project.id)} current={workspace.id} />
            {project.kind === "git" && <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => openNewWorkspace(project.id)}>
                <GitBranchPlus />{msg("New worktree…")}
              </DropdownMenuItem>
            </>}
          </DropdownMenuContent>}
        </DropdownMenu>
      </>}
    </div>
  );
}

export function WorkspaceLead({ workspace, menu = false }: { workspace: Workspace; menu?: boolean }) {
  const project = useProjectsStore(s => s.byId[workspace.projectId]);
  const navigate = useRouterStore(s => s.navigate);
  const sidebarOpen = useWorkspaceStore(s => s.sidebarOpen);
  const home = () => navigate({ screen: "welcome", homeWorkspaceId: workspace.id });
  if (menu) return <DropdownMenuItem onSelect={home}><House />{msg("Home")}</DropdownMenuItem>;
  return <>
    <Hint label={msg("Home")}>
      <button type="button" className="workspace-home" aria-label={msg("Home")}
        onClick={home}>
        <House size={16} />
      </button>
    </Hint>
    {!sidebarOpen && project && <WorkspacePath workspace={workspace} project={project} />}
  </>;
}
