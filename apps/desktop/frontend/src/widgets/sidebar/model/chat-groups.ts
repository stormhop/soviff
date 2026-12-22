import type { Thread } from "../../../entities/session/model/types";
import type { Project, Workspace } from "../../../entities/workspace/model/generated-workspace";
import { agentState } from "../../../shared/ui/agent-state-dot";

export type ChatGroup = { id: "needs" | "failed" | "working" | "recent"; label: string; threads: Thread[] };

export function groupChats(
  threads: Thread[],
  workspaces: Record<string, Workspace>,
  projects: Record<string, Project>,
  workerIds: ReadonlySet<string>,
  search: string,
): ChatGroup[] {
  const query = search.trim().toLowerCase();
  const groups: ChatGroup[] = [
    { id: "needs", label: "Needs you", threads: [] },
    { id: "failed", label: "Errors", threads: [] },
    { id: "working", label: "In progress", threads: [] },
    { id: "recent", label: "Recent", threads: [] },
  ];
  for (const thread of threads) {
    const workspace = workspaces[thread.workspaceId ?? ""];
    const project = workspace && projects[workspace.projectId];
    if (!project || project.hiddenAt || workspace.isArchived || thread.archived || thread.status === "idle") continue;
    const state = agentState(thread.status);
    const needs = state === "needs" || state === "blocked";
    if (workerIds.has(thread.id) && !needs) continue;
    if (query && ![thread.title, project.displayName, workspace.displayName, workspace.branch]
      .some((value) => value?.toLowerCase().includes(query))) continue;
    groups[needs ? 0 : state === "failed" && thread.unread ? 1 : state === "working" ? 2 : 3].threads.push(thread);
  }
  return groups
    .filter((group) => group.threads.length > 0)
    .map((group) => ({ ...group, threads: group.threads.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) }));
}
