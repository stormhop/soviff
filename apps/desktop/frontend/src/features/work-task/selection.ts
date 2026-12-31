import type { Project, Workspace } from "../../entities/workspace/model/generated-workspace";

export type Choice =
  | { kind: "project"; projectId: string; workspaceId?: string }
  | { kind: "nearby"; path: string; name: string }
  | { kind: "remote"; url: string; name: string };

export function choiceKey(choice: Choice) {
  if (choice.kind === "project") return "project:" + choice.projectId;
  return choice.kind === "nearby" ? "nearby:" + choice.path : "remote:" + choice.url;
}

export function toggleChoice(choices: Choice[], choice: Choice) {
  const key = choiceKey(choice);
  return choices.some((item) => choiceKey(item) === key)
    ? choices.filter((item) => choiceKey(item) !== key)
    : [...choices, choice];
}

export function replaceChoice(choices: Choice[], choice: Choice) {
  const key = choiceKey(choice);
  return choices.map((item) => (choiceKey(item) === key ? choice : item));
}

export function repositoryLink(text: string) {
  const value = text.trim();
  if (!/^(?:(?:https?|ssh|git):\/\/[^\s/]+\/|file:\/\/\/|[\w.-]+@[\w.-]+:)[^\s]+$/.test(value)) return;
  const path = value.split("/-/")[0].replace(/[/\\]+$/, "").replace(/\.git$/, "");
  const name = path.split(/[/:]/).pop();
  return name ? { kind: "remote" as const, url: value, name } : undefined;
}

export function choiceNames(choices: Choice[], projectName: (id: string) => string | undefined) {
  return choices.map((choice) => (choice.kind === "project" ? projectName(choice.projectId) ?? "" : choice.name)).filter(Boolean);
}

export type ProjectGroup = { id: string; name: string; projects: Project[] };

export function selectableProjects(projects: Project[], spaceId: string | undefined, query: string, taken: ReadonlySet<string>) {
  const needle = query.trim().toLowerCase();
  const groups = new Map<string, ProjectGroup>();
  for (const project of projects) {
    if (project.kind !== "git" || project.task || project.hiddenAt || taken.has(project.id)) continue;
    if (spaceId && project.spaceId && project.spaceId !== spaceId) continue;
    const text = [project.displayName, project.projectGroupName, project.path].join(" ").toLowerCase();
    if (needle && !text.includes(needle)) continue;
    const id = project.projectGroupId ?? "";
    const group = groups.get(id) ?? { id, name: project.projectGroupName ?? "", projects: [] };
    group.projects.push(project);
    groups.set(id, group);
  }
  return [...groups.values()].sort((a, b) => Number(!a.id) - Number(!b.id));
}

export function reusableWorktrees(projectId: string, workspaces: Workspace[], tasks: ReadonlySet<string>) {
  return workspaces
    .filter((workspace) =>
      workspace.projectId === projectId && workspace.kind === "worktree" && !workspace.isMain && !workspace.isArchived &&
      !workspace.isSleeping && !workspace.prunable && !workspace.pathUnavailable && !!workspace.branch && !!workspace.head &&
      workspace.setupState !== "creating" && !(workspace.taskId && tasks.has(workspace.taskId)))
    .sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt));
}
