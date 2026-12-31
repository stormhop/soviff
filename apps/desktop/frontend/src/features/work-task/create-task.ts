import { useThreadsStore } from "../../entities/session/model/threads-store";
import { reduceProjects, useProjectsStore } from "../../entities/project/model/projects-store";
import { reduceWorkspaces, useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import type { Event } from "../../entities/session/model/generated";
import { listProjects, workspaceSnapshot } from "../../shared/api/workspaces";
import { connectRepository, createTask, type CreatedTask, type TaskMember, type TaskRequest } from "../../shared/api/work-tasks";
import { openSidebarTab } from "../../widgets/right-sidebar/tabs";
import type { Choice } from "./selection";
import { memberRequest, rememberBases, type TaskNames } from "./task-names";

export async function connectChoices(choices: Choice[], names: TaskNames, spaceId: string, onProgress: (name: string) => void) {
  const members: TaskMember[] = [];
  for (const choice of choices) {
    if (choice.kind === "project") {
      members.push(memberRequest(choice, names));
      continue;
    }
    onProgress(choice.name);
    const project = await connectRepository(spaceId, choice.kind === "nearby" ? { path: choice.path } : { text: choice.url });
    reduceProjects([{ type: "project.updated", data: project } as unknown as Event]);
    members.push({ ...memberRequest(choice, names), projectId: project.id });
  }
  return members;
}

export async function syncCatalog() {
  const [projects, workspaces] = await Promise.all([listProjects(""), workspaceSnapshot("")]);
  const known = useProjectsStore.getState().byId;
  const present = useWorkspacesStore.getState().byId;
  const added = (type: string, data: unknown) => ({ type, data }) as Event;
  reduceProjects(projects.filter((project) => !known[project.id]).map((project) => added("project.updated", project)));
  reduceWorkspaces(workspaces.filter((workspace) => !present[workspace.id]).map((workspace) => added("workspace.created", workspace)));
}

export async function startTask(
  request: Omit<TaskRequest, "members" | "name" | "branchName">,
  choices: Choice[],
  names: TaskNames,
  onProgress: (name: string) => void,
): Promise<CreatedTask> {
  const members = await connectChoices(choices, names, request.spaceId ?? "", onProgress);
  onProgress("");
  const created = await createTask({ ...request, name: names.name.trim(), branchName: names.branch.trim(), members });
  rememberBases(members);
  const { thread, workspaceId } = created;
  useThreadsStore.setState((state) => state.threadsById[thread.id] ? state : {
    threadsById: { ...state.threadsById, [thread.id]: thread },
    threadIdsByRepo: { ...state.threadIdsByRepo, [thread.repo]: [thread.id, ...(state.threadIdsByRepo[thread.repo] ?? [])] },
  });
  if (!useWorkspacesStore.getState().byId[workspaceId]) await syncCatalog();
  return created;
}

export const openTaskChat = (created: CreatedTask) =>
  openSidebarTab(created.workspaceId, "agent-session", created.thread.id, created.thread.title);
