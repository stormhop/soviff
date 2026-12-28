import { setTaskChat } from "../../entities/ui-layout/model/task-chat";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { activeSpaceId } from "../../entities/space/model/spaces";
import {
  apply,
  chatLayoutWorkspace,
  currentLayout,
  loadLayout,
  makeChatTab,
} from "../../entities/workspace-layout/model/tabs-store";
import { createChat } from "../../entities/session/model/create-chat";
import { removeUnusedAttachments, storeDraftAttachment } from "../../entities/session/model/draft-storage";
import { useThreadsStore } from "../../entities/session/model/threads-store";
import type { Attachment, Thread } from "../../entities/session/model/types";
import { msg } from "../../shared/i18n/use-translate";
import { openTarget } from "../../shared/api/activity";
import { wakeWorkspaces } from "../../shared/api/workspaces";
import { tasksWindow } from "../../shared/router/hash-router";
import { openSidebarTab } from "../../widgets/right-sidebar/tabs";

function taskWorkspace(workspaceId: string, space: string, translate: typeof msg) {
  const workspace = useWorkspacesStore.getState().byId[workspaceId];
  const project = workspace && useProjectsStore.getState().byId[workspace.projectId];
  if (
    !workspace ||
    workspace.isArchived ||
    workspace.hiddenAt ||
    workspace.pathUnavailable ||
    !project ||
    project.hiddenAt ||
    project.pathUnavailable ||
    (space && space !== project.spaceId)
  ) {
    throw new Error(translate("Workspace is unavailable"));
  }
  return workspace;
}

export async function showTaskChat(thread: Thread, beside: boolean, space = activeSpaceId(), translate = msg) {
  const workspaceId = thread.workspaceId;
  if (!workspaceId || thread.archived) throw new Error(translate("Workspace is unavailable"));
  taskWorkspace(workspaceId, space, translate);
  if (tasksWindow) {
    openTarget(workspaceId, "chat:" + thread.id);
    return;
  }
  if (!beside) {
    await openSidebarTab(workspaceId, "agent-session", thread.id, thread.title);
    return;
  }
  const host = chatLayoutWorkspace(workspaceId, thread.id);
  await loadLayout(host);
  const layout = currentLayout(host);
  if (!layout) throw new Error(translate("Workspace is unavailable"));
  if (!layout.tabs.some((tab) => tab.contentType === "agent-session" && tab.entityId === thread.id))
    apply(host, { type: "open", tab: makeChatTab(host, layout.activeGroupId, thread) });
  setTaskChat(space, { workspaceId, threadId: thread.id, host });
}

export async function createTaskDraft(options: {
  workspaceId: string;
  spaceId?: string;
  provider: string;
  prompt: string;
  title: string;
  threadId?: string;
  issue?: Thread["issue"];
  attachment: Attachment;
  translate?: typeof msg;
}) {
  const { workspaceId, provider, prompt, title, issue, attachment, threadId, translate = msg } = options;
  const space = options.spaceId ?? activeSpaceId();
  const workspace = taskWorkspace(workspaceId, space, translate);
  if (workspace.isSleeping) await wakeWorkspaces([workspaceId]);
  const stored = await storeDraftAttachment(attachment);
  try {
    taskWorkspace(workspaceId, options.spaceId ?? activeSpaceId(), translate);
    const chat = threadId
      ? useThreadsStore.getState().threadsById[threadId]
      : await createChat({ workspaceId, provider, title, issue });
    if (!chat || chat.archived || chat.workspaceId !== workspaceId || chat.provider !== provider) {
      throw new Error(translate("The selected chat is no longer available."));
    }
    const store = useThreadsStore.getState();
    const draft = store.getDraft(chat.repo, chat.id);
    store.setDraft(chat.repo, chat.id, {
      ...draft,
      prompt: [draft.prompt, prompt].filter(Boolean).join("\n\n"),
      attachments: [...(draft.attachments ?? []), stored],
    });
    return chat;
  } catch (error) {
    await removeUnusedAttachments([stored]).catch(() => undefined);
    throw error;
  }
}
