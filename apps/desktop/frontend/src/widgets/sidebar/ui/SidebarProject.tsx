import { msg } from "../../../shared/i18n/use-translate";
import { useRef, useState } from "react";
import {
  ChevronRight,
  CircleHelp,
  Eye,
  EyeOff,
  FolderTree,
  GitBranch,
  MoreHorizontal,
  Workflow,
  Plus,
  Shapes,
  SlidersHorizontal,
  Trash2,
  Pin,
  PinOff,
  FolderOpen,
  ChevronsDownUp,
  ChevronsUpDown,
  FolderInput,
  FolderSearch,
  Layers,
} from "lucide-react";
import type { Provider } from "../../../entities/provider/model/types";
import { ProjectCreateMenu, projectWorkspaces, recentWorkspace, WorkspaceChoices } from "./WorkspaceChoices";
import { requestProjectLocate } from "../../../features/project-location/ProjectFolderLocator";
import type { Project, Workspace } from "../../../entities/workspace/model/generated-workspace";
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
import { Hint } from "../../../shared/ui/Hint";
import { SidebarStatus } from "./SidebarStatus";
import { ProjectBadge } from "../../../entities/project/ui/ProjectBadge";
import { projectSpaceId, useSpaces } from "../../../entities/space/model/spaces";
import { SpaceIcon } from "../../../entities/space/ui/SpaceIcon";
import { openSpacesDialog } from "../../../features/spaces/spaces-dialog";
import { confirmProjectRemoval, ProjectGroupDialog, projectGroups } from "./ProjectGroupDialog";

export function SidebarProject({
  project,
  projects,
  collapsed,
  count,
  hasRequests,
  status,
  toggle,
  hide,
  canCreate,
  compact,
  current,
  agents,
  pinned,
  pin,
  reviewWorktrees,
  expand,
  onStep,
  onEmpty,
}: {
  project: Project;
  projects: Project[];
  collapsed: boolean;
  count: number;
  hasRequests?: boolean;
  status?: string;
  toggle: () => void;
  hide: () => void;
  canCreate: boolean;
  compact: boolean;
  current?: string;
  agents?: Provider[];
  pinned: boolean;
  pin: () => void;
  reviewWorktrees: () => void;
  expand: (workspaceId: string) => void;
  onStep: (direction: -1 | 1) => void;
  onEmpty: (workspace: Workspace) => void;
}) {
  const title = useRef<HTMLButtonElement>(null);
  const closeMenu = (event: Event) => {
    event.preventDefault();
    if (document.activeElement === document.body) title.current?.focus({ preventScroll: true });
  };
  const [hovered, setHovered] = useState(false);
  const [menu, setMenu] = useState(false);
  const [groupForm, setGroupForm] = useState(false);
  const spaces = useSpaces();
  const spaceId = projectSpaceId(project, spaces);
  const moveToSpace = (id: string) => void updateProject(project.id, { spaceId: id }).catch(reportError);
  const groups = menu ? projectGroups(projects) : new Map<string, string>();
  const workspaces = menu ? projectWorkspaces(project.id) : [];
  const hiddenWorktrees = project.foundWorktrees?.filter((entry) => entry.hidden).length ?? 0;
  const canCreateWorktree = canCreate && project.kind === "git";
  const empty = compact && !count && !hasRequests;
  const needsYou = compact && (collapsed || empty) && (hasRequests || status === "needs" || status === "blocked");
  const open = () => {
    const all = projectWorkspaces(project.id);
    const workspace = all.find((w) => w.isMain) ?? recentWorkspace(all, current);
    if (!workspace) return;
    expand(workspace.id);
    onEmpty(workspace);
  };
  const settings = (target?: string) =>
    useRouterStore.getState().navigate({ screen: "settings", settingsSection: `repo-${project.id}`, target });
  const group = (id: string, name: string) =>
    updateProject(project.id, { projectGroupId: id, projectGroupName: name });
  return (
    <div
      className="ws-project"
      data-current={current || undefined}
      data-actions-visible={hovered || menu || undefined}
      onPointerOver={(event) => setHovered(event.currentTarget.contains(event.target as Node))}
      onPointerOut={(event) => {
        if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setHovered(false);
      }}
      onPointerCancel={() => setHovered(false)}
      onContextMenu={(event) => {
        event.preventDefault();
        setMenu(true);
      }}
    >
      <button
        ref={title}
        className="ws-project-title"
        aria-expanded={empty ? undefined : !collapsed}
        onClick={empty ? open : toggle}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") onStep(e.key === "ArrowDown" ? 1 : -1);
          else if (!empty && e.key === "ArrowLeft" && !collapsed) toggle();
          else if (!empty && e.key === "ArrowRight" && collapsed) toggle();
          else return;
          e.preventDefault();
        }}
      >
        <ProjectBadge project={project} sidebar className="ws-project-badge" />
        <span className="ws-project-name">
          <span className="truncate">{project.displayName}</span>
          {project.pathUnavailable && <span className="shrink-0 text-2xs text-destructive">{msg("Folder unavailable")}</span>}
          {pinned && <Pin size={11} className="shrink-0 text-muted-foreground" aria-label={msg("Pinned")} />}
          {needsYou && (
            <span className="ws-project-attention" aria-label={msg("Needs you")} role="img">
              <CircleHelp size={13} />
              <span>{msg("Needs you")}</span>
            </span>
          )}
        </span>
        {!empty && <ChevronRight className="ws-project-chevron" size={14} aria-hidden="true" />}
      </button>
      {!needsYou && (collapsed || empty || !compact) && status && status !== "idle" && <SidebarStatus state={status} />}
      {!compact && collapsed && count > 0 && <span className="ws-project-count">{count}</span>}
      <DropdownMenu open={menu} onOpenChange={setMenu}>
        <DropdownMenuTrigger asChild>
          <button
            className="ws-project-more"
            aria-label={msg("Actions for ") + project.displayName}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <MoreHorizontal size={14} />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" side="right" onCloseAutoFocus={closeMenu}>
          {project.pathUnavailable && (
            <DropdownMenuItem onSelect={() => requestProjectLocate(project.id)}>
              <FolderSearch />
              {msg("Locate project folder")}
            </DropdownMenuItem>
          )}
          {compact && canCreateWorktree && !project.pathUnavailable && (
            <ProjectCreateMenu project={project} current={current} agents={agents} expand={expand} submenu />
          )}
          {workspaces.length > 0 && (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <FolderOpen />
                {msg("Open workspace")}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <WorkspaceChoices workspaces={workspaces} current={current} />
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          )}
          {compact && (
            <DropdownMenuItem onSelect={pin}>
              {pinned ? <PinOff /> : <Pin />}
              {pinned ? msg("Unpin project") : msg("Pin project")}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => settings()}>
            <SlidersHorizontal />
            {msg("Project settings")}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => settings("worktrees")}>
            <GitBranch />
            {msg("Worktrees")}
          </DropdownMenuItem>
          {hiddenWorktrees > 0 && (
            <DropdownMenuItem onSelect={reviewWorktrees}>
              <Eye />
              {msg("Hidden worktrees ({{count}})", { count: hiddenWorktrees })}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => settings("scripts")}>
            <Workflow />
            {msg("Setup and archive")}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => settings("project-icon")}>
            <Shapes />
            {msg("Change project icon")}
          </DropdownMenuItem>
          {!empty && (
            <DropdownMenuItem onSelect={toggle}>
              {collapsed ? <ChevronsUpDown /> : <ChevronsDownUp />}
              {collapsed ? msg("Expand project") : msg("Collapse project")}
            </DropdownMenuItem>
          )}
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <Layers />
              {msg("Move to space")}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="max-w-72">
              {spaces.map((space) => (
                <DropdownMenuItem key={space.id} disabled={spaceId === space.id} onSelect={() => moveToSpace(space.id)}>
                  <SpaceIcon space={space} />
                  <span className="truncate">{space.name}</span>
                </DropdownMenuItem>
              ))}
              {spaceId && <DropdownMenuItem onSelect={() => moveToSpace("")}>{msg("Remove from space")}</DropdownMenuItem>}
              {spaces.length > 0 && <DropdownMenuSeparator />}
              <DropdownMenuItem onSelect={() => openSpacesDialog({ create: true, projectId: project.id })}>
                <Plus />
                {msg("New space…")}
              </DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuItem onSelect={() => setGroupForm(true)}>
            <FolderTree />
            {msg("New group from project…")}
          </DropdownMenuItem>
          {groups.size > 0 && (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <FolderInput />
                {msg("Move to group")}
              </DropdownMenuSubTrigger>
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
            <DropdownMenuItem onSelect={() => void group("", "").catch(reportError)}>
              {msg("Remove from group")}
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={hide}>
            <EyeOff />
            {msg("Hide from sidebar")}
          </DropdownMenuItem>
          <DropdownMenuItem
            variant="destructive"
            onSelect={() => void confirmProjectRemoval(project).catch(reportError)}
          >
            <Trash2 />
            {msg("Remove project…")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {canCreateWorktree && !project.pathUnavailable ? (
        <Hint label={msg("Create worktree")}>
          <button
            type="button"
            className="ws-project-new"
            aria-label={msg("Create worktree in {{project}}", { project: project.displayName })}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => openNewWorkspace(project.id)}
          >
            <Plus size={15} />
          </button>
        </Hint>
      ) : compact && !project.pathUnavailable && (
        <ProjectCreateMenu project={project} current={current} agents={agents} expand={expand} onCloseAutoFocus={closeMenu} />
      )}
      {groupForm && <ProjectGroupDialog project={project} close={() => setGroupForm(false)} />}
    </div>
  );
}
