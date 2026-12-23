import { useState } from "react";
import { Check, Folder, GitBranch, MessageSquarePlus, House, Moon, Plus, SquareTerminal } from "lucide-react";
import { useProjectsStore } from "../../../entities/project/model/projects-store";
import { workspaceLabel } from "../../../entities/workspace/model/workspace-name";
import { useWorkspacesStore } from "../../../entities/workspace/model/workspaces-store";
import type { Project, Workspace } from "../../../entities/workspace/model/generated-workspace";
import type { Provider } from "../../../entities/provider/model/types";
import type { Thread } from "../../../entities/session/model/types";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import { AgentIcon } from "../../../shared/ui/agent-icon";
import { Hint } from "../../../shared/ui/Hint";
import { msg } from "../../../shared/i18n/use-translate";
import { api } from "../../../shared/api/client";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
} from "../../../shared/ui/dropdown-menu";
import { openSidebarTab } from "../../right-sidebar/tabs";
import { openWorkspace, reportError } from "./WorkspaceMenu";
import { compareWorkspaces } from "../model/sidebar-rows";

export function projectWorkspaces(projectId: string) {
  const { byId, idsByProject } = useWorkspacesStore.getState();
  return (idsByProject[projectId] ?? []).map(id => byId[id]).filter(w => w && !w.isArchived).sort(compareWorkspaces);
}

export function recentWorkspace(workspaces: Workspace[], active?: string) {
  if (workspaces.length < 2) return workspaces[0];
  const current = workspaces.find((w) => w.id === active);
  if (current) return current;
  try {
    const saved = localStorage.getItem("soviff.projectWorkspace." + workspaces[0].projectId);
    if (saved) {
      const match = workspaces.find((w) => w.id === saved && !w.isSleeping);
      if (match) return match;
    }
  } catch {}
  return workspaces.find(w => !w.isSleeping) ?? workspaces[0];
}

export function WorkspaceChoices({ workspaces, current, onChoose }: {
  workspaces: Workspace[];
  current?: string;
  onChoose?: (id: string) => void;
}) {
  return workspaces.map((w) => {
    const Icon = w.isSleeping ? Moon : w.kind === "folder" ? Folder : w.isMain ? House : GitBranch;
    const label = w.branch || workspaceLabel(w, useProjectsStore.getState().byId[w.projectId]?.displayName);
    return (
      <DropdownMenuItem
        key={w.id}
        className="max-w-72"
        disabled={!!onChoose && (w.isSleeping || w.prunable || w.pathUnavailable || w.setupState === "creating")}
        onSelect={(event) => {
          if (onChoose) {
            event.preventDefault();
            onChoose(w.id);
          } else openWorkspace(w.id);
        }}
      >
        <Icon />
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {!w.isMain && w.branch && label.toLowerCase() !== w.displayName.toLowerCase() && <small className="max-w-24 truncate text-muted-foreground">{w.displayName}</small>}
        {w.id === current && <Check className="ml-auto" />}
      </DropdownMenuItem>
    );
  });
}

export async function createWorkspaceTab(workspaceId: string, provider?: string) {
  const workspace = useWorkspacesStore.getState().byId[workspaceId];
  if (!workspace || workspace.pathUnavailable) return;
  if (provider !== undefined) {
    const thread = await api<Thread>("chat/create", { workspaceId, title: "New chat", provider });
    await openSidebarTab(workspaceId, "agent-session", thread.id, thread.title);
  } else await openSidebarTab(workspaceId, "terminal", crypto.randomUUID(), "Terminal");
}

export function ProjectCreateMenu({ project, current, agents, expand, submenu, onCloseAutoFocus }: {
  project: Project;
  current?: string;
  agents?: Provider[];
  expand: (workspaceId: string) => void;
  submenu?: boolean;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState("");
  const [choosing, setChoosing] = useState(false);
  const workspaces = open ? projectWorkspaces(project.id).filter((item) => !item.pathUnavailable) : [];
  const workspace = recentWorkspace(workspaces, target || current);
  const disabled = !workspace || project.pathUnavailable || workspace.isSleeping || workspace.prunable || workspace.pathUnavailable || workspace.setupState === "creating";
  const label = msg("New chat in {{project}}", { project: project.displayName });
  async function create(provider?: string) {
    if (disabled) return;
    await createWorkspaceTab(workspace.id, provider);
    useWorkspaceStore.getState().setWorkspaceBoardOpen(false);
    expand(workspace.id);
  }
  const onOpenChange = (next: boolean) => {
    setOpen(next);
    setChoosing(false);
    if (next) setTarget("");
  };
  const items = (
    <>
      {workspaces.length > 1 && workspace && <DropdownMenuSub open={choosing} onOpenChange={setChoosing}>
        <DropdownMenuSubTrigger>
          <GitBranch />
          <span className="truncate">{workspace.branch || workspace.displayName}</span>
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          <WorkspaceChoices workspaces={workspaces} current={workspace.id} onChoose={(id) => {
            setTarget(id);
            setChoosing(false);
          }} />
        </DropdownMenuSubContent>
      </DropdownMenuSub>}
      {agents?.map(agent => (
        <DropdownMenuItem key={agent.id} aria-label={agent.name} disabled={disabled} onSelect={() => void create(agent.id).catch(reportError)}>
          <AgentIcon agent={agent.id} />{agent.name}
        </DropdownMenuItem>
      ))}
      <DropdownMenuSeparator />
      <DropdownMenuItem disabled={disabled} onSelect={() => void create().catch(reportError)}>
        <SquareTerminal />{msg("Terminal")}
      </DropdownMenuItem>
    </>
  );
  if (submenu) {
    return (
      <DropdownMenuSub open={open} onOpenChange={onOpenChange}>
        <DropdownMenuSubTrigger>
          <MessageSquarePlus />{msg("New chat or terminal")}
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="[--menu-min-width:12rem] [--menu-max-width:18rem]">{items}</DropdownMenuSubContent>
      </DropdownMenuSub>
    );
  }
  return (
    <DropdownMenu modal={false} open={open} onOpenChange={onOpenChange}>
      <Hint label={label}>
        <DropdownMenuTrigger asChild>
          <button type="button" className="ws-project-new" aria-label={label} onPointerDown={(e) => e.stopPropagation()}>
            <Plus size={15} />
          </button>
        </DropdownMenuTrigger>
      </Hint>
      <DropdownMenuContent align="start" side="right" className="[--menu-min-width:12rem] [--menu-max-width:18rem]" onCloseAutoFocus={onCloseAutoFocus}>
        <DropdownMenuLabel className="truncate">{project.displayName}</DropdownMenuLabel>
        {items}
        {workspace && <DropdownMenuItem onSelect={() => openWorkspace(workspace.id)}>
          <Folder />{msg("Open workspace")}
        </DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
