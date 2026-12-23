import { WorkspaceMergeDialog } from "./WorkspaceMergeDialog";
import { useQuery } from "@tanstack/react-query";
import { msg } from "../../../shared/i18n/use-translate";
import {
  Archive,
  Mail,
  MailOpen,
  Bot,
  Copy,
  ExternalLink,
  EyeOff,
  FolderOpen,
  FolderPlus,
  Folders,
  FolderTree,
  GitBranchPlus,
  Network,
  GitFork,
  GitMerge,
  Workflow,
  Kanban,
  MessageSquare,
  PinOff,
  Moon,
  Pencil,
  Pin,
  Sun,
  Trash2,
  BellMinus,
  BellRing,
  CircleX,
  type LucideIcon,
} from "lucide-react";
import { osPlatform } from "../../../app/platform";
import { openNewWorkspace } from "../../../shared/commands/new-workspace";
import { openCleanup } from "../../../features/workspace-cleanup/cleanup";
import { useRef, useState, type MouseEvent as ReactMouseEvent, type ReactElement } from "react";
import type { Provider } from "../../../entities/provider/model/types";
import type { Thread, ThreadSnapshot } from "../../../entities/session/model/types";
import type { Workspace } from "../../../entities/workspace/model/generated-workspace";
import { workspaceStatusLabel, workspaceStatusDefinitions } from "../../../entities/workspace/model/workspace-statuses";
import { useThreadsStore } from "../../../entities/session/model/threads-store";
import { useProjectsStore } from "../../../entities/project/model/projects-store";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { useWorkspacesStore } from "../../../entities/workspace/model/workspaces-store";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import { apply, chatLayoutWorkspace, closedSessionToastId, currentLayout, loadLayout } from "../../../entities/workspace-layout/model/tabs-store";
import { api } from "../../../shared/api/client";
import { copyText } from "../../../shared/lib/clipboard";
import {
  sleepWorkspaces,
  wakeWorkspaces,
  updateWorkspace,
  updateProject,
} from "../../../shared/api/workspaces";
import { routedThreadId, useRouterStore } from "../../../shared/router/hash-router";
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
import { useProjectSettings } from "../../../entities/space/model/spaces";
import { confirmProjectRemoval, ProjectGroupDialog, projectGroups } from "./ProjectGroupDialog";
import { eligibleParents, WorkspaceParentDialog } from "./WorkspaceParentDialog";
import { ChatRowDialog } from "./ChatRowDialog";
import { hideFromSoviff } from "../model/worktree-visibility";
import { openSidebarTab } from "../../right-sidebar/tabs";
import { confirmClosingPinnedTabs, syncWorkspaceTab } from "../../tab-group/tab-navigation";

export function openWorkspace(id: string, chat?: string) {
  useWorkspaceStore.getState().setWorkspaceBoardOpen(false);
  const workspace = useWorkspacesStore.getState().byId[id];
  const project =
    workspace && useProjectsStore.getState().byId[workspace.projectId];
  const host = chat ? chatLayoutWorkspace(id, chat) : id;
  const layout = currentLayout(host);
  const group = layout?.groups.find((g) => g.id === layout.activeGroupId);
  const tabId = chat ? "chat:" + chat : group?.activeTabId;
  const tab = tabId && layout?.tabs.find((entry) => entry.id === tabId);
  if (tab && (group?.id !== tab.groupId || group.activeTabId !== tab.id)) {
    apply(host, { type: "focus", group: tab.groupId, id: tab.id });
  }
  if (!chat && !tabId?.startsWith("chat:")) useThreadsStore.getState().setActiveThreadId("");
  else if (useThreadsStore.getState().heldUnreadId === chat)
    useThreadsStore.setState({ heldUnreadId: "" });
  if (project?.kind === "folder" || (!chat && workspace?.kind === "folder")) {
    const layout = useWorkspaceStore.getState();
    layout.setActiveRepo(chat ? project.path : workspace.path);
    layout.setSourceBranch("");
  }
  useRouterStore.getState().navigate({
    screen: "workspaces",
    workspaceId: host,
    ...(tabId && { tabId }),
  });
}
export async function closeSidebarChat(thread: Thread) {
  if (!thread.workspaceId) return;
  const ws = chatLayoutWorkspace(thread.workspaceId, thread.id);
  await loadLayout(ws);
  const tabs = currentLayout(ws)?.tabs.filter((t) => t.contentType === "agent-session" && t.entityId === thread.id);
  if (!tabs?.length || !(await confirmClosingPinnedTabs(tabs))) return;
  const ids = tabs.map((t) => t.id);
  if (!currentLayout(ws)?.tabs.some((t) => ids.includes(t.id))) return;
  apply(ws, { type: "close", ids });
  const { route } = useRouterStore.getState();
  if (route.screen === "workspaces" && (route.workspaceId === ws || routedThreadId(route) === thread.id))
    syncWorkspaceTab(ws);
  useWorkspaceStore.getState().addUndoToast({
    id: closedSessionToastId(thread.id),
    compact: true,
    text: msg("Session closed"),
    actionLabel: msg("Reopen tab"),
    onAction: () => {
      const current = useThreadsStore.getState().threadsById[thread.id];
      if (!current || current.archived || !useWorkspacesStore.getState().byId[ws]) return;
      void openSidebarTab(ws, "agent-session", current.id, current.title).catch(reportError);
    },
  });
}
export function reportError(error: unknown) {
  useWorkspaceStore
    .getState()
    .setToast(error instanceof Error ? error.message : String(error));
}

function OpenInMenu({ workspaceId }: { workspaceId: string }) {
  const targets = useQuery({
    queryKey: ["system/open-in-targets"],
    queryFn: () => api<string[]>("system/open-in-targets"),
    staleTime: 30_000,
    retry: false,
  });
  const apps = Object.entries({
    finder: osPlatform === "mac" ? msg("Finder") : msg("File Manager"),
    terminal: msg("Terminal"),
    goland: "GoLand",
    vscode: "VS Code",
    zed: "Zed",
    cursor: "Cursor",
  }).filter(([id]) => targets.data?.includes(id));

  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger><FolderOpen />{msg("Open in")}</ContextMenuSubTrigger>
      <ContextMenuSubContent>
        {!apps.length && (
          <Item disabled>
            {targets.isPending ? <span className="loading-cue">{msg("Loading…")}</span> : targets.isError
              ? msg("Could not load applications") : msg("No applications available")}
          </Item>
        )}
        {apps.map(([id, label]) => (
          <Item key={id} onSelect={() => {
            void api("system/open-in", { workspaceId, text: id }).catch(() => {
              reportError(msg("Could not open the folder in {{app}}. Check that the folder and application are available.", { app: label }));
              void targets.refetch();
            });
          }}>
            {id === "finder" ? <FolderOpen /> : <ExternalLink />}{label}
          </Item>
        ))}
      </ContextMenuSubContent>
    </ContextMenuSub>
  );
}

export function WorkspaceMenu({
  workspace,
  selected,
  select,
  edit,
  agents,
  children,
}: {
  workspace: Workspace;
  selected: string[];
  select: () => void;
  edit: () => void;
  agents?: Provider[];
  children: ReactElement;
}) {
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState<"group" | "parent" | "merge">();
  const [chatId, setChatId] = useState<string>();
  const contextChatId = useRef<string>(undefined);
  const contextOrigin = useRef<{ x: number; y: number } | null>(null);
  const [chatDialog, setChatDialog] = useState<{ type: "rename" | "delete"; thread: Thread }>();
  const [handingOff, setHandingOff] = useState(false);
  const chat = useThreadsStore((s) => chatId ? s.threadsById[chatId] : undefined);
  const ids = !chat && selected.includes(workspace.id) ? selected : [workspace.id];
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
  const settings = useProjectSettings(workspace.projectId);
  const handoffTargets = chat && !workspace.isSleeping && !chat.outcome
    ? agents?.filter((agent) => agent.id !== (chat.provider || settings.provider))
    : undefined;
  const projects = useProjectsStore.getState().byId;
  const project = projects[workspace.projectId];
  const groups = open && single ? projectGroups(Object.values(projects)) : new Map<string, string>();
  const canCreateChild = !workspace.isSleeping && project?.kind === "git";
  const canSetParent = open && single && eligibleParents(workspace, catalog).length > 0;
  const removable = targets.filter((w) => w.kind === "worktree" && !w.isMain);
  const action = (label: string, run: () => unknown, Icon: LucideIcon, destructive = false, disabled = false, key = label) => (
    <Item
      key={key}
      variant={destructive ? "destructive" : "default"}
      disabled={disabled}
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
    if (chat && field === "isUnread") {
      const next = chat.unread ? "read" : "unread";
      return action(chat.unread ? off : on,
        () => api("thread/attention", { id: chat.id, action: next }),
        chat.unread ? MailOpen : Mail);
    }
    if (chat && field === "isMuted") {
      const muted = chat.notificationsMuted ?? workspace.isMuted;
      return action(muted ? off : on,
        () => api("thread/attention", { id: chat.id, action: muted ? "unmute" : "mute" }),
        muted ? BellRing : BellMinus);
    }
    const value = !targets.every((w) => w[field]);
    const Icon = {
      isPinned: value ? Pin : PinOff,
      isMuted: value ? BellMinus : BellRing,
      isUnread: value ? Mail : MailOpen,
    }[field];
    return action(
      value ? on : off,
      () => Promise.all(ids.map((id) => updateWorkspace(id, { [field]: value }))),
      Icon,
    );
  }
  function rememberContext(event: ReactMouseEvent<HTMLElement>) {
    if (!(event.target instanceof Element) || !event.currentTarget.contains(event.target)) return;
    contextOrigin.current = { x: event.clientX, y: event.clientY };
    contextChatId.current = event.target.closest<HTMLElement>("[data-sidebar-chat]")?.dataset.sidebarChat;
  }
  async function handoff(thread: Thread, provider: string) {
    if (handingOff) return;
    setHandingOff(true);
    try {
      const snap = await api<ThreadSnapshot>("thread/handoff", { id: thread.id, provider });
      useThreadsStore.getState().hydrateSnapshot(snap);
      await openSidebarTab(workspace.id, "agent-session", snap.thread.id, snap.thread.title);
    } finally {
      setHandingOff(false);
    }
  }
  async function removeChat(thread: Thread, operation: "archive" | "delete") {
    const host = chatLayoutWorkspace(workspace.id, thread.id);
    await loadLayout(host);
    await api("thread/" + operation, { id: thread.id });
    const tabs = currentLayout(host)?.tabs ?? [];
    const ids = tabs.filter((tab) => tab.contentType === "agent-session" && tab.entityId === thread.id)
      .map((tab) => tab.id);
    apply(host, { type: "close", ids, forget: true });
    const router = useRouterStore.getState();
    if (routedThreadId(router.route) === thread.id)
      router.navigate({ screen: "workspaces", workspaceId: host }, { replace: true });
  }
  return (
    <>
      <ContextMenu
        onOpenChange={(next) => {
          setOpen(next);
          setChatId(next ? contextChatId.current : undefined);
          if (next && !contextChatId.current) select();
        }}
      >
        <ContextMenuTrigger
          asChild
          onContextMenu={rememberContext}
          onPointerDown={(event) => {
            if (event.pointerType !== "mouse") rememberContext(event);
          }}
          onKeyDown={(event) => {
            if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
            const target = event.target;
            if (!(target instanceof HTMLElement) || !target.matches("[data-card], [data-sidebar-chat]")) return;
            event.preventDefault();
            const { left, bottom } = target.getBoundingClientRect();
            target.dispatchEvent(new MouseEvent("contextmenu", {
              bubbles: true,
              cancelable: true,
              clientX: left,
              clientY: bottom,
              button: 2,
            }));
          }}
        >
          {children}
        </ContextMenuTrigger>
        {open && (
          <ContextMenuContent
            className="ws-context-menu min-w-52"
            onPointerUpCapture={(event) => {
              const point = contextOrigin.current;
              contextOrigin.current = null;
              if (point && Math.hypot(event.clientX - point.x, event.clientY - point.y) < 4)
                event.preventDefault();
            }}
          >
            {chat && (
              <>
                <ContextMenuLabel>{msg("Chat")}</ContextMenuLabel>
                {action(msg("Close session"), () => closeSidebarChat(chat), CircleX)}
                {!chat.outcome && action(msg("Rename chat"), () => setChatDialog({ type: "rename", thread: chat }), Pencil)}
                {toggle("isUnread", msg("Mark Read"), msg("Mark Unread"))}
                {toggle("isMuted", msg("Unmute Notifications"), msg("Mute Notifications"))}
                {!!handoffTargets?.length && (
                  <ContextMenuSub>
                    <ContextMenuSubTrigger disabled={handingOff}>
                      <Bot className="size-3.5" />{msg("Hand off to agent")}</ContextMenuSubTrigger>
                    <ContextMenuSubContent>
                      {handoffTargets.map((agent) => action(
                        agent.name, () => handoff(chat, agent.id), Bot, false, false, agent.id,
                      ))}
                    </ContextMenuSubContent>
                  </ContextMenuSub>
                )}
                {!chat.outcome && action(msg("Archive chat"), () => removeChat(chat, "archive"), Archive)}
                {!chat.outcome && !chat.worktree && action(msg("Delete chat…"), () => setChatDialog({ type: "delete", thread: chat }), Trash2, true)}
                <ContextMenuSeparator />
              </>
            )}
            <ContextMenuLabel>{single ? msg("Workspace") : msg("{{count}} workspaces", { count: ids.length })}</ContextMenuLabel>
            {single && !chat && !workspace.isSleeping && action(msg("New chat"), async () => {
              const thread = await api<Thread>("chat/create", { workspaceId: workspace.id, title: "New chat", provider: settings.provider });
              await openSidebarTab(workspace.id, "agent-session", thread.id, thread.title);
            }, MessageSquare)}
            {canCreateChild && single && !chat && action(msg("Create child workspace"), () =>
              openNewWorkspace(workspace.projectId, "", "", "", workspace.id), GitBranchPlus)}
            {single && action(msg("Edit Details…"), edit, Pencil)}
            {single && (chat
              ? toggle("isPinned", msg("Unpin all workspace chats"), msg("Pin all workspace chats"))
              : toggle("isPinned", msg("Unpin workspace"), msg("Pin workspace")))}
            <ContextMenuSub>
              <ContextMenuSubTrigger>
                <Kanban className="size-3.5" />{single ? msg("Move to Status") : msg("Move Statuses To")}
              </ContextMenuSubTrigger>
              <ContextMenuSubContent>
                {workspaceStatusDefinitions(settings, targets.map((w) => w.workspaceStatus))
                  .filter((status) => !status.hidden)
                  .map((status) => action(workspaceStatusLabel(status), () => Promise.all(ids.map((id) =>
                    updateWorkspace(id, { workspaceStatus: status.id }))), Kanban, false, false, status.id))}
              </ContextMenuSubContent>
            </ContextMenuSub>
            {single && <>
              <OpenInMenu workspaceId={workspace.id} />
              <ContextMenuSub>
                <ContextMenuSubTrigger><Copy className="size-3.5" />{msg("Copy")}</ContextMenuSubTrigger>
                <ContextMenuSubContent>
                  {action(msg("Folder path"), () => copyText(workspace.path), Copy)}
                  {action(msg("Workspace name"), () => copyText(workspace.displayName), Copy)}
                  {branch && action(msg("Branch"), () => copyText(branch), Copy)}
                </ContextMenuSubContent>
              </ContextMenuSub>
              {(canCreateChild || canSetParent || parentId) && (
                <ContextMenuSub>
                  <ContextMenuSubTrigger><GitFork className="size-3.5" />{msg("Parent & Children")}</ContextMenuSubTrigger>
                  <ContextMenuSubContent>
                    {canCreateChild && action(msg("Create child workspace"), () =>
                      openNewWorkspace(workspace.projectId, "", "", "", workspace.id), GitBranchPlus)}
                    {canSetParent && action(
                      parentId ? msg("Change parent workspace…") : msg("Set parent workspace…"),
                      () => setDialog("parent"),
                      FolderTree,
                    )}
                    {parentId && catalog[parentId] &&
                      action(msg("Open Parent Workspace"), () => openWorkspace(parentId), Workflow)}
                    {parentId && action(msg("Remove from parent"), () => api("workspace/detach-parent", {id: workspace.id}), GitFork)}
                  </ContextMenuSubContent>
                </ContextMenuSub>
              )}
            </>}
            {subtree.length > 1 ? (
              <ContextMenuSub>
                <ContextMenuSubTrigger><Moon className="size-3.5" />{msg("Sleep")}</ContextMenuSubTrigger>
                <ContextMenuSubContent>
                  {action(msg("This Workspace"), () => sleepWorkspaces(ids), Moon)}
                  {action(msg("With Descendants ({{count}})", { count: subtree.length - 1 }), () => sleepWorkspaces(subtree), Network)}
                </ContextMenuSubContent>
              </ContextMenuSub>
            ) : action(allSleeping ? msg("Wake") : msg("Sleep"), () => (allSleeping ? wakeWorkspaces : sleepWorkspaces)(ids), allSleeping ? Sun : Moon)}
            {single && !chat && toggle("isUnread", msg("Mark Read"), msg("Mark Unread"))}
            {single && !chat && toggle("isMuted", msg("Unmute Notifications"), msg("Mute Notifications"))}
            {single && removable.length === 1 && !workspace.isSleeping &&
              action(msg("Merge and finish…"), () => setDialog("merge"), GitMerge)}
            {!chat && removable.length > 0 && (
              <>
                {action(msg("Hide from Soviff"), () => hideFromSoviff(removable), EyeOff)}
                {action(
                  msg("Delete workspace…"),
                  () => openCleanup("delete", removable.map((w) => w.id)),
                  Trash2,
                  true,
                )}
                {action(msg("Archive"), () => openCleanup("archive", removable.map((w) => w.id)), Archive)}
              </>
            )}
            {single && project && (
              <>
                <ContextMenuSeparator />
                <ContextMenuLabel>{msg("Project")}</ContextMenuLabel>
                <ContextMenuSub>
                  <ContextMenuSubTrigger><Folders className="size-3.5" />{msg("Project Group")}</ContextMenuSubTrigger>
                  <ContextMenuSubContent>
                    {action(msg("New group from project…"), () => setDialog("group"), FolderPlus)}
                    {project.projectGroupId && action(
                      msg("Remove from group"),
                      () => updateProject(project.id, { projectGroupId: "", projectGroupName: "" }),
                      CircleX,
                    )}
                    {groups.size > 0 && <>
                      <ContextMenuSeparator />
                      <ContextMenuLabel>{msg("Move to group")}</ContextMenuLabel>
                      {[...groups].map(([id, name]) => action(
                        name,
                        () => updateProject(project.id, { projectGroupId: id, projectGroupName: name }),
                        Folders,
                        false,
                        project.projectGroupId === id,
                        id,
                      ))}
                    </>}
                  </ContextMenuSubContent>
                </ContextMenuSub>
                {!chat && workspace.isMain && action(
                  msg("Remove Project from Soviff"), () => confirmProjectRemoval(project), Trash2, true,
                )}
              </>
            )}
          </ContextMenuContent>
        )}
      </ContextMenu>
      {dialog === "group" && project && <ProjectGroupDialog project={project} close={() => setDialog(undefined)} />}
      {dialog === "merge" && <WorkspaceMergeDialog workspace={workspace} close={() => setDialog(undefined)} />}
      {dialog === "parent" && <WorkspaceParentDialog workspace={workspace} close={() => setDialog(undefined)} />}
      {chatDialog && <ChatRowDialog
        dialog={chatDialog.type}
        title={chatDialog.thread.title}
        close={() => setChatDialog(undefined)}
        save={(title) => chatDialog.type === "rename"
          ? api("thread/rename", { id: chatDialog.thread.id, title })
          : removeChat(chatDialog.thread, "delete")}
      />}
    </>
  );
}
