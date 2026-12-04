import { useState } from "react";
import { EyeOff, FolderTree, MoreHorizontal, Plus, Shapes, SlidersHorizontal, Trash2 } from "lucide-react";
import type { Project } from "../../../entities/workspace/model/generated-workspace";
import { useRouterStore } from "../../../shared/router/hash-router";
import { removeProject, updateProject } from "../../../shared/api/workspaces";
import { confirmAction } from "../../../shared/ui/confirm-dialog";
import { openNewWorkspace } from "../../../shared/commands/new-workspace";
import { Dialog, DialogContent, DialogTitle, DialogFooter } from "../../../shared/ui/dialog";
import { Button } from "../../../shared/ui/button";
import { Input } from "../../../shared/ui/input";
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
import { ProjectBadge } from "../../../entities/project/ui/ProjectBadge";


export function SidebarProject({
  project,
  projects,
  collapsed,
  toggle,
  hide,
  canCreate,
}: {
  project: Project;
  projects: Project[];
  collapsed: boolean;
  toggle: () => void;
  hide: () => void;
  canCreate: boolean;
}) {
  const [menu, setMenu] = useState(false);
  const [groupForm, setGroupForm] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const groups = new Map(
    projects.flatMap((p) =>
      p.projectGroupId ? [[p.projectGroupId, p.projectGroupName || p.displayName] as const] : [],
    ),
  );
  const settings = (target?: string) =>
    useRouterStore.getState().navigate({ screen: "settings", settingsSection: `repo-${project.id}`, target });
  const group = (id: string, name: string) =>
    updateProject(project.id, { projectGroupId: id, projectGroupName: name });
  async function remove() {
    if (
      await confirmAction({
        title: "Remove " + project.displayName + "?",
        description: "Remove this project and its workspaces from Hunklo.",
        confirmLabel: "Remove project",
        destructive: true,
      })
    ) {
      await removeProject(project.id);
    }
  }
  return (
    <div
      className="ws-project group mx-2 flex h-9 items-center gap-1 rounded-md px-1.5"
      onContextMenu={(event) => {
        event.preventDefault();
        setMenu(true);
      }}
    >
      <button
        className="flex min-w-0 flex-1 items-center gap-1.5 text-[13px] font-semibold"
        aria-expanded={!collapsed}
        onClick={toggle}
      >
        <ProjectBadge project={project} />
        <span className="truncate">{project.displayName}</span>
      </button>
      {canCreate && project.kind === "git" && (
        <button aria-label="Create workspace for project" onClick={() => openNewWorkspace(project.id)}>
          <Plus size={13} />
        </button>
      )}
      <DropdownMenu open={menu} onOpenChange={setMenu}>
        <DropdownMenuTrigger asChild>
          <button aria-label={"Actions for " + project.displayName}>
            <MoreHorizontal size={14} />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuItem onSelect={() => settings()}>
            <SlidersHorizontal />
            Project settings
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => settings("project-icon")}>
            <Shapes />
            Change project icon
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={toggle}>{collapsed ? "Expand" : "Collapse"} project</DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => {
              setName("");
              setGroupForm(true);
            }}
          >
            <FolderTree />
            New group from project…
          </DropdownMenuItem>
          {groups.size > 0 && (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>Move to group</DropdownMenuSubTrigger>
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
              Remove from group
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={hide}>
            <EyeOff />
            Hide from sidebar
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onSelect={() => void remove().catch(reportError)}>
            <Trash2 />
            Remove project…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {groupForm && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!busy) setGroupForm(open);
          }}
        >
          <DialogContent size="form" aria-describedby={undefined}>
            <DialogTitle>New project group</DialogTitle>
            <form
              className="grid gap-3"
              onSubmit={async (event) => {
                event.preventDefault();
                if (!name.trim() || busy) return;
                setBusy(true);
                try {
                  await group(crypto.randomUUID(), name.trim());
                  setGroupForm(false);
                } catch (e) {
                  reportError(e);
                } finally {
                  setBusy(false);
                }
              }}
            >
              <Input
                autoFocus
                aria-label="Group name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={200}
                required
              />
              <DialogFooter>
                <Button type="button" variant="outline" disabled={busy} onClick={() => setGroupForm(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={busy || !name.trim()}>
                  Create group
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
