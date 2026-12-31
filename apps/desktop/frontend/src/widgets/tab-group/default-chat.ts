import { createChat, isUntouchedChat } from "../../entities/session/model/create-chat";
import { useThreadsStore } from "../../entities/session/model/threads-store";
import { workspaceSettings } from "../../entities/space/model/spaces";
import { useWorkspaceStore } from "../../entities/ui-layout/model/ui-layout-store";
import type { Tab } from "../../entities/workspace-layout/model/layout";
import { apply, currentLayout, loadLayout, makeTab } from "../../entities/workspace-layout/model/tabs-store";
import { useRouterStore } from "../../shared/router/hash-router";

const freeChat = (workspaceId: string) =>
  Object.values(useThreadsStore.getState().threadsById).find((thread) =>
    thread.workspaceId === workspaceId && !thread.archived && !thread.issue && !thread.teamRole && isUntouchedChat(thread));

export async function openDefaultChat(workspaceId: string, { blocks = () => true, reuse = false }: {
  blocks?: (tab: Tab) => boolean;
  reuse?: boolean;
} = {}) {
  const store = useWorkspaceStore.getState();
  if (store.creatingDefaultChat.includes(workspaceId)) return;
  store.setCreatingDefaultChat(workspaceId, true);
  try {
    await loadLayout(workspaceId);
    const layout = currentLayout(workspaceId);
    if (!layout || layout.tabs.some(blocks)) return;
    const provider = workspaceSettings(workspaceId).provider;
    const chat = (reuse && freeChat(workspaceId)) || await createChat({ workspaceId, title: "New chat", provider });
    const tab = {
      ...makeTab(workspaceId, layout.activeGroupId, "agent-session", chat.id, chat.title),
      agentSessionAgent: chat.provider || provider,
    };
    apply(workspaceId, { type: "open", tab });
    const { route, navigate } = useRouterStore.getState();
    if (route.screen === "workspaces" && route.workspaceId === workspaceId)
      navigate({ screen: "workspaces", workspaceId, tabId: tab.id }, { replace: true });
  } finally {
    useWorkspaceStore.getState().setCreatingDefaultChat(workspaceId, false);
  }
}
