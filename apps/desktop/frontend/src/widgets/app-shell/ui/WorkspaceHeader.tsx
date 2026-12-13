import { useState } from "react";
import {
  Check, ChevronDown, ChevronRight, Ellipsis, Folder, GitBranch, GitBranchPlus,
  MessageSquarePlus, Pencil, Settings, SquareTerminal,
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
import { EditWorkspaceDetails } from "../../sidebar/ui/EditWorkspaceDetails";
import { projectWorkspaces, recentWorkspace, WorkspaceChoices } from "../../sidebar/ui/WorkspaceChoices";
import { openWorkspace } from "../../sidebar/ui/WorkspaceMenu";
import { DockToggle } from "./ShellChrome";
import { WorkspaceUsage } from "../../status-bar/WorkspaceUsage";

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

export function WorkspaceHeader({ workspace }: { workspace?: Workspace }) {
  const [editing, setEditing] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const project = useProjectsStore(s => workspace && s.byId[workspace.projectId]);
  const active = useRouterStore(s => s.route.screen === "workspaces");
  const boardOpen = useWorkspaceStore(s => s.workspaceBoardOpen);
  const loaded = useWorkspaceStore(s => !s.initializing);
  const showWorkspace = active && !boardOpen && loaded && !!project && !!workspace;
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
        {showWorkspace && (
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
                <DropdownMenuContent align="start" className="min-w-52">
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
        <WorkspaceUsage />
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
      </div>
      {showWorkspace && <DockToggle />}
    </>
  );
}
