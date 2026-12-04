import {
  Archive,
  Bell,
  BellOff,
  Copy,
  ExternalLink,
  FolderOpen,
  GitBranchPlus,
  Network,
  GitFork,
  Workflow,
  Kanban,
  PinOff,
  Moon,
  Pencil,
  Pin,
  Sun,
  Trash2,
  BellMinus,
  BellRing,
  type LucideIcon,
} from "lucide-react";
import { openNewWorkspace } from "../../../shared/commands/new-workspace";
import { openCleanup } from "../../../features/workspace-cleanup/cleanup";
import { useState, type ReactElement } from "react";
import type { Workspace } from "../../../entities/workspace/model/generated-workspace";
import { useThreadsStore } from "../../../entities/session/model/threads-store";
import { useProjectsStore } from "../../../entities/project/model/projects-store";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { useWorkspacesStore } from "../../../entities/workspace/model/workspaces-store";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import { api } from "../../../shared/api/client";
import {
  sleepWorkspaces,
  wakeWorkspaces,
  updateWorkspace,
} from "../../../shared/api/workspaces";
import { useRouterStore } from "../../../shared/router/hash-router";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem as Item,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "../../../shared/ui/context-menu";

export function openWorkspace(id: string, chat?: string) {
  const workspace = useWorkspacesStore.getState().byId[id];
  const project =
    workspace && useProjectsStore.getState().byId[workspace.projectId];
  if (!chat) useThreadsStore.getState().setActiveThreadId("");
  if (project?.kind === "folder" || (!chat && workspace?.kind === "folder")) {
    const layout = useWorkspaceStore.getState();
    layout.setActiveRepo(chat ? project.path : workspace.path);
    layout.setSourceBranch("");
  }
  useRouterStore.getState().navigate({
    screen: "workspaces",
    workspaceId: id,
    ...(chat && { tabId: "chat:" + chat }),
  });
}
export function reportError(error: unknown) {
  useWorkspaceStore
    .getState()
    .setToast(error instanceof Error ? error.message : String(error));
}
export function WorkspaceMenu({
  workspace,
  selected,
  select,
  edit,
  children,
}: {
  workspace: Workspace;
  selected: string[];
  select: () => void;
  edit: () => void;
  children: ReactElement;
}) {
  const [open, setOpen] = useState(false);
  const ids = selected.includes(workspace.id) ? selected : [workspace.id];
  const catalog = useWorkspacesStore.getState().byId;
  const targets = ids.map((id) => catalog[id]).filter(Boolean);
  const { branch, parentId } = workspace;
  const single = ids.length === 1;
  const allSleeping = targets.every((w) => w.isSleeping);
  const subtree = [workspace.id];
  if (open && single && !allSleeping) {
    const childrenByParent = new Map<string, string[]>();
    for (const w of Object.values(catalog)) {
      if (!w.parentId || w.isArchived || w.projectId !== workspace.projectId) continue;
      const children = childrenByParent.get(w.parentId) ?? [];
      children.push(w.id);
      childrenByParent.set(w.parentId, children);
    }
    const seen = new Set(subtree);
    for (const id of subtree) {
      for (const child of childrenByParent.get(id) ?? []) {
        if (seen.has(child)) continue;
        seen.add(child);
        subtree.push(child);
      }
    }
  }
  const customStatuses = useSettingsStore(s => s.settings.workspaceStatuses);
  const canCreateChild = !workspace.isSleeping && useProjectsStore.getState().byId[workspace.projectId]?.kind === "git";
  const action = (label: string, run: () => unknown, Icon: LucideIcon) => (
    <Item
      key={label}
      onSelect={() => {
        void Promise.resolve().then(run).catch(reportError);
      }}
    >
      <Icon className="size-3.5" />
      {label}
    </Item>
  );
  function toggle(
    field: "isPinned" | "isMuted" | "isUnread",
    off: string,
    on: string,
  ) {
    const value = !targets.every((w) => w[field]);
    const Icon =
      field === "isPinned"
        ? value ? Pin : PinOff
        : field === "isMuted"
          ? value
            ? BellMinus
            : BellRing
          : value
            ? Bell
            : BellOff;
    return action(
      value ? on : off,
      () =>
        Promise.all(ids.map((id) => updateWorkspace(id, { [field]: value }))),
      Icon,
    );
  }
  const external = (text: string) =>
    Promise.all(
      targets.map((w) => api("system/open-in", { repo: w.path, text })),
    );
  return (
    <ContextMenu
      onOpenChange={(next) => {
        setOpen(next);
        if (next) select();
      }}
    >
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      {open && (
        <ContextMenuContent className="min-w-52">
          {!single && (
            <ContextMenuLabel>{ids.length} workspaces</ContextMenuLabel>
          )}
          {subtree.length > 1 ? (
            <ContextMenuSub>
              <ContextMenuSubTrigger><Moon className="size-3.5" />Sleep</ContextMenuSubTrigger>
              <ContextMenuSubContent>
                {action("This Workspace", () => sleepWorkspaces(ids), Moon)}
                {action("With Descendants (" + (subtree.length - 1) + ")", () => sleepWorkspaces(subtree), Network)}
              </ContextMenuSubContent>
            </ContextMenuSub>
          ) : action(allSleeping ? "Wake" : "Sleep", () => (allSleeping ? wakeWorkspaces : sleepWorkspaces)(ids), allSleeping ? Sun : Moon)}
          {single && toggle("isUnread", "Mark Read", "Mark Unread")}
          {single && toggle("isMuted", "Unmute Notifications", "Mute Notifications")}
          {targets.every((w) => w.kind === "worktree" && !w.isMain) && (
            <>
              {action("Archive", () => openCleanup("archive", ids), Archive)}
              {action(
                "Delete workspace…",
                () => openCleanup("delete", ids),
                Trash2,
              )}
            </>
          )}
          <ContextMenuSeparator />
          {single && action("Edit Details…", edit, Pencil)}
          {single && toggle("isPinned", "Unpin", "Pin")}
          <ContextMenuSub>
            <ContextMenuSubTrigger>
              <Kanban className="size-3.5" />{single ? "Move to Status" : "Move Statuses To"}
            </ContextMenuSubTrigger>
            <ContextMenuSubContent>
              {[...new Set(["todo", "in-progress", "in-review", "completed",
                ...customStatuses.split(",").map(s => s.trim()), ...targets.map(w => w.workspaceStatus)])]
                .filter((status): status is string => !!status)
                .map(status => action(status, () => Promise.all(ids.map(id => updateWorkspace(id, { workspaceStatus: status }))), Kanban))}
            </ContextMenuSubContent>
          </ContextMenuSub>
          {single && <>
            <ContextMenuSeparator />
            <ContextMenuSub>
              <ContextMenuSubTrigger><ExternalLink className="size-3.5" />Open in</ContextMenuSubTrigger>
              <ContextMenuSubContent>
                {Object.entries({ finder: "Finder", terminal: "Terminal", goland: "GoLand",
                  vscode: "VS Code", zed: "Zed", cursor: "Cursor" }).map(([id, label]) =>
                  action(label, () => external(id), id === "finder" ? FolderOpen : ExternalLink))}
              </ContextMenuSubContent>
            </ContextMenuSub>
            <ContextMenuSub>
              <ContextMenuSubTrigger><Copy className="size-3.5" />Copy</ContextMenuSubTrigger>
              <ContextMenuSubContent>
                {action("Path", () => navigator.clipboard.writeText(workspace.path), Copy)}
                {action("Worktree Name", () => navigator.clipboard.writeText(workspace.displayName), Copy)}
                {branch && action("Branch", () => navigator.clipboard.writeText(branch), Copy)}
              </ContextMenuSubContent>
            </ContextMenuSub>
            {(canCreateChild || parentId && catalog[parentId]) && (
              <ContextMenuSub>
                <ContextMenuSubTrigger><GitFork className="size-3.5" />Parent &amp; Children</ContextMenuSubTrigger>
                <ContextMenuSubContent>
                  {canCreateChild && action("Create child workspace", () =>
                    openNewWorkspace(workspace.projectId, "", "", "", workspace.id), GitBranchPlus)}
                  {parentId && catalog[parentId] &&
                    action("Open Parent Workspace", () => openWorkspace(parentId), Workflow)}
                  {parentId && action("Remove from parent", () => api("workspace/detach-parent", {id: workspace.id}), GitFork)}
                </ContextMenuSubContent>
              </ContextMenuSub>
            )}
          </>}
        </ContextMenuContent>
      )}
    </ContextMenu>
  );
}
