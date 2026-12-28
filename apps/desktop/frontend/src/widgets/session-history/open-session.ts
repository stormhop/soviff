import type { ThreadSnapshot } from "../../entities/session/model/types";
import { useThreadsStore } from "../../entities/session/model/threads-store";
import { reduceProjects, useProjectsStore } from "../../entities/project/model/projects-store";
import type { Project, Workspace } from "../../entities/workspace/model/generated-workspace";
import { reduceWorkspaces } from "../../entities/workspace/model/workspaces-store";
import { api } from "../../shared/api/client";
import { queryClient } from "../../shared/api/query-client";
import { listWorkspaces, wakeWorkspaces, workspaceSnapshot } from "../../shared/api/workspaces";
import { msg } from "../../shared/i18n/use-translate";
import { openSidebarTab } from "../right-sidebar/tabs";
import type { AgentSession } from "./session-library";

const usable = (workspace: Workspace) =>
  !workspace.isArchived &&
  !workspace.isSleeping &&
  !workspace.prunable &&
  !workspace.pathUnavailable &&
  !workspace.archivedCheckout &&
  workspace.setupState !== "creating";

export async function ensureOwner(workspaceId: string) {
  if (!workspaceId)
    throw new Error(msg("The original workspace is unavailable."));
  let available = await workspaceSnapshot(workspaceId);
  let workspace = available.find((item) => item.id === workspaceId);
  if (!workspace || !usable(workspace)) {
    if (!workspace || workspace.isArchived)
      await api("workspace/restore", { id: workspaceId });
    available = await listWorkspaces();
    workspace = available.find((item) => item.id === workspaceId);
    if (workspace?.isSleeping) {
      await wakeWorkspaces([workspaceId]);
      available = await listWorkspaces();
      workspace = available.find((item) => item.id === workspaceId);
    }
  }
  if (!workspace || !usable(workspace))
    throw new Error(msg("The original workspace is unavailable."));
  if (!useProjectsStore.getState().byId[workspace.projectId])
    reduceProjects([], await api<Project[]>("projects/list"));
  reduceWorkspaces([], available);
}

export function linkSession(session: AgentSession, snapshot: ThreadSnapshot) {
  const { id, workspaceId } = snapshot.thread;
  queryClient.setQueriesData<AgentSession[]>(
    { queryKey: ["agent-sessions"] },
    (sessions) =>
      sessions?.map((item) =>
        item.path === session.path ? { ...item, chatId: id, workspaceId } : item,
      ),
  );
  useThreadsStore.getState().hydrateSnapshot(snapshot);
}

export async function openAgentSession(session: AgentSession, fallbackWorkspace = "") {
  let workspaceId = session.workspaceId;
  if (!workspaceId) {
    workspaceId = (await api<Workspace>("sessions/original-workspace", {
      workspaceId: fallbackWorkspace,
      path: session.path,
    })).id;
  }
  await ensureOwner(workspaceId);
  const snapshot = await api<ThreadSnapshot>("sessions/import", { workspaceId, path: session.path });
  linkSession(session, snapshot);
  const owner = snapshot.thread.workspaceId || workspaceId;
  if (owner !== workspaceId) await ensureOwner(owner);
  await openSidebarTab(owner, "agent-session", snapshot.thread.id, snapshot.thread.title);
  void queryClient.invalidateQueries({ queryKey: ["sessions"] });
  void queryClient.invalidateQueries({ queryKey: ["agent-sessions"] });
}
