import type { ReactNode } from "react";
import { Maximize2, X } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { useProjectsStore } from "../../../entities/project/model/projects-store";
import { chatDisplayTitle } from "../../../entities/provider/model/types";
import { useThreadsStore } from "../../../entities/session/model/threads-store";
import { useActiveSpace } from "../../../entities/space/model/spaces";
import { useWorkspacesStore } from "../../../entities/workspace/model/workspaces-store";
import { useTabsStore } from "../../../entities/workspace-layout/model/tabs-store";
import { setTaskChat, resizeTaskChat, useTaskChat } from "../../../entities/ui-layout/model/task-chat";
import { openSidebarTab } from "../../right-sidebar/tabs";
import { reportError } from "../../../shared/api/activity";
import { msg } from "../../../shared/i18n/use-translate";
import { tasksWindow } from "../../../shared/router/hash-router";
import { AgentIcon } from "../../../shared/ui/agent-icon";
import { Button } from "../../../shared/ui/button";
import { Hint } from "../../../shared/ui/Hint";
import type { ShellColumn } from "../../app-shell/ui/AppShell";
import { sidebarState, SidebarStatus } from "../../sidebar/ui/SidebarStatus";
import { chatStatus } from "../../../entities/session/model/chat-status";

export function useTaskChatColumn(
  active: boolean,
  render: (id: string, workspaceId: string, repo: string, path: string) => ReactNode,
): ShellColumn | undefined {
  const space = useActiveSpace();
  const key = space?.id ?? "";
  const target = useTaskChat((s) => (active && !tasksWindow ? s.targets[key] : undefined));
  const width = useTaskChat((s) => s.width);
  const open = useTabsStore(
    (s) =>
      !!target &&
      s.tabsByWorktree[target.host]?.some(
        (tab) => tab.contentType === "agent-session" && tab.entityId === target.threadId,
      ),
  );
  const id = open ? target?.threadId : undefined;
  const thread = useThreadsStore(
    useShallow((s) => {
      const chat = id && s.threadsById[id];
      if (!chat || chat.archived) return;
      const { workspaceId, title, provider, status, unread, repo } = chat;
      return { workspaceId, title, provider, status, unread, repo };
    }),
  );
  const ws = useWorkspacesStore((s) => (thread?.workspaceId ? s.byId[thread.workspaceId] : undefined));
  const project = useProjectsStore((s) => (ws ? s.byId[ws.projectId] : undefined));
  if (
    !target ||
    !id ||
    !thread ||
    !ws ||
    ws.id !== target.workspaceId ||
    !project ||
    ws.hiddenAt ||
    ws.isArchived ||
    project.hiddenAt ||
    (space && project.spaceId !== space.id)
  )
    return;
  const title = chatDisplayTitle(thread.title);
  const branch = ws.branch || ws.displayName;
  return {
    id: "task-agent",
    kind: "dock",
    sheet: true,
    width,
    minWidth: 350,
    maxWidth: 920,
    onResize: resizeTaskChat,
    body: (
      <aside className="task-agent-panel" aria-label={msg("Chat beside tasks")}>
        <header>
          <AgentIcon agent={thread.provider} className="size-4 shrink-0" />
          <Hint label={[project.displayName, branch, title].filter(Boolean).join(" · ")}>
            <span className="min-w-0 flex-1 truncate">
              {project.displayName} · {title}
            </span>
          </Hint>
          <SidebarStatus state={sidebarState(chatStatus(thread), thread.unread)} />
          <Hint label={msg("Open in workspace")}>
            <Button
              size="icon-toolbar"
              variant="ghost-muted"
              aria-label={msg("Open in workspace")}
              onClick={() => {
                void openSidebarTab(ws.id, "agent-session", id, thread.title).catch(reportError);
              }}
            >
              <Maximize2 />
            </Button>
          </Hint>
          <Hint label={msg("Hide chat")}>
            <Button
              size="icon-toolbar"
              variant="ghost-muted"
              aria-label={msg("Hide chat")}
              onClick={() => setTaskChat(key)}
            >
              <X />
            </Button>
          </Hint>
        </header>
        <div className="min-h-0 min-w-0 flex-1">{render(id, ws.id, thread.repo, ws.path)}</div>
      </aside>
    ),
  };
}
