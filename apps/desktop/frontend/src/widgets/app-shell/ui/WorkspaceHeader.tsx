import { useState } from "react";
import {
  Check, ChevronDown, ChevronRight, Ellipsis, Folder, GitBranch, GitBranchPlus, House,
  MessageSquarePlus, Moon, Pencil, Settings, SquareTerminal, Sun,
} from "lucide-react";
import { resolveLightTheme, useSettingsStore } from "../../../entities/settings/model/settings-store";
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
import { EditWorkspaceDetails } from "../../sidebar/ui/EditWorkspaceDetails";
import { projectWorkspaces, recentWorkspace, WorkspaceChoices } from "../../sidebar/ui/WorkspaceChoices";
import { openWorkspace } from "../../sidebar/ui/WorkspaceMenu";
import { DockToggle, ScratchpadToggle, StatusBarRestore } from "./ShellChrome";

function ProjectPicker({ project }: { project: Project }) {
  const [open, setOpen] = useState(false);
  const projects = useProjectsStore((s) => s.byId);
  const ids = useProjectsStore((s) => s.ids);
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
      <PopoverContent align="start" className="w-72">
        <Command density="menu" label={label} loop>
          <CommandInput aria-label={msg("Find project")} placeholder={msg("Find project")} />
          <CommandList className="scrollbar-sleek max-h-80 overscroll-none p-1">
            <CommandEmpty>{msg("No matching projects")}</CommandEmpty>
            {open && ids.map(id => {
              const item = projects[id];
              if (!item || item.hiddenAt) return null;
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
      </PopoverContent>
    </Popover>
  );
}

function HomeTools({ workspace }: { workspace: Workspace }) {
  const light = useSettingsStore(s => resolveLightTheme(s.settings.themeMode, s.systemLight));
  const label = light ? msg("Switch to dark theme") : msg("Switch to light theme");
  const dockOpen = useWorkspaceStore(s => s.dockOpen);
  const { data } = useGitStateQuery(workspace.path, !dockOpen && workspace.kind !== "folder" && !!workspace.head);
  const count = !dockOpen && data ? new Set([...(data.staged ?? []), ...(data.unstaged ?? [])].map(file => file.path)).size : 0;
  return <>
    {count > 0 && (
      <button type="button" className="home-changes" onClick={() => useWorkspaceStore.getState().setDockOpen(true)}>
        <GitBranch size={13} />{msg("{{count}} files", { count, defaultValue_one: "{{count}} file" })}
      </button>
    )}
    <Hint label={label}>
      <button type="button" aria-label={label} onClick={() => useSettingsStore.getState().toggleTheme()}>
        {light ? <Moon size={15} /> : <Sun size={15} />}
      </button>
    </Hint>
  </>;
}

export function WorkspaceHeader({ workspace }: { workspace?: Workspace }) {
  const [editing, setEditing] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const project = useProjectsStore(s => workspace && s.byId[workspace.projectId]);
  const active = useRouterStore(s => s.route.screen === "workspaces");
  const home = useRouterStore(s => s.route.screen === "welcome");
  const loaded = useWorkspaceStore(s => !s.initializing);
  const showWorkspace = active && loaded && !!project && !!workspace;
  const git = useGitStateQuery(workspace?.path ?? "", showWorkspace && workspace.kind !== "folder" && !!workspace.head);
  const branch = git.data?.branch || workspace?.branch;
  const ids = useWorkspacesStore(s => workspace && s.idsByProject[workspace.projectId]);
  const navigate = useRouterStore(s => s.navigate);
  function newTab(kind: "new-chat" | "terminal") {
    window.dispatchEvent(new CustomEvent("workspace-tab-command", { detail: kind }));
  }
  return (
    <>
      <div className="workspace-header justify-end">
        {home && workspace && <span className="mr-auto flex items-center gap-2 px-2 text-ui font-medium"><House size={14} />{msg("Home")}</span>}
        {showWorkspace && (
          <div className="workspace-path">
            <Hint label={msg("Home")}>
              <button type="button" aria-label={msg("Home")} onClick={() => navigate({ screen: "welcome", homeWorkspaceId: workspace.id })}>
                <House size={15} />
              </button>
            </Hint>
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
                <DropdownMenuContent align="start" className="[--menu-min-width:13rem]">
                  {choosing && <WorkspaceChoices workspaces={projectWorkspaces(project.id)} current={workspace.id} />}
                  {project.kind === "git" && <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={() => openNewWorkspace(project.id)}>
                      <GitBranchPlus />{msg("New workspace")}
                    </DropdownMenuItem>
                  </>}
                </DropdownMenuContent>
              </DropdownMenu>
            </>}
          </div>
        )}
        <StatusBarRestore />
        {home && workspace && <HomeTools workspace={workspace} />}
        {showWorkspace && (
          <DropdownMenu modal={false}>
            <Hint label={msg("Workspace actions")}>
              <DropdownMenuTrigger asChild>
                <button type="button" aria-label={msg("Workspace actions")}><Ellipsis size={15} /></button>
              </DropdownMenuTrigger>
            </Hint>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => newTab("new-chat")}>
                <MessageSquarePlus />{msg("New chat")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => newTab("terminal")}>
                <SquareTerminal />{msg("New Terminal Tab")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setEditing(true)}>
                <Pencil />{msg("Edit Details…")}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => navigate({ screen: "settings", settingsSection: `repo-${project.id}` })}>
                <Settings />{msg("Project settings")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {showWorkspace && editing && <EditWorkspaceDetails key={workspace.id} workspace={workspace} close={() => setEditing(false)} />}
        <ScratchpadToggle />
      </div>
      {(showWorkspace || (home && workspace)) && <DockToggle />}
    </>
  );
}
