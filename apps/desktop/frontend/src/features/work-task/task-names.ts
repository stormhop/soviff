import type { TaskMember } from "../../shared/api/work-tasks";
import { choiceKey, type Choice } from "./selection";

export type TaskNames = {
  name: string;
  branch: string;
  base?: string;
  bases: Record<string, string>;
  branches: Record<string, string>;
};

export const emptyNames: TaskNames = { name: "", branch: "", bases: {}, branches: {} };

export const baseOf = (choice: Choice, names: TaskNames) => names.bases[choiceKey(choice)] ?? names.base ?? "";

export function memberRequest(choice: Choice, names: TaskNames): TaskMember {
  if (choice.kind === "project" && choice.workspaceId) return { workspaceId: choice.workspaceId };
  const branchName = names.branches[choiceKey(choice)]?.trim();
  const baseRef = baseOf(choice, names);
  return {
    ...(choice.kind === "project" && { projectId: choice.projectId }),
    ...(baseRef && { baseRef }),
    ...(branchName && { branchName }),
  };
}

export const knownMembers = (choices: Choice[], names: TaskNames) =>
  choices.filter((choice) => choice.kind === "project").map((choice) => memberRequest(choice, names));

export function canNameTask(names: TaskNames, prompt: string) {
  const branch = names.branch.trim();
  return !!(names.name.trim() || prompt.trim() || (branch && !branch.endsWith("/")));
}

export function sharedBranches(lists: string[][]) {
  const counts = new Map<string, number>();
  for (const list of lists) for (const branch of list) counts.set(branch, (counts.get(branch) ?? 0) + 1);
  return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
}

const basesKey = "soviff.taskBases";

export function rememberedBases(): Record<string, string> {
  try {
    const saved = JSON.parse(localStorage.getItem(basesKey) ?? "{}");
    return saved && typeof saved === "object" ? saved : {};
  } catch {
    return {};
  }
}

export function rememberBases(members: TaskMember[]) {
  const saved = rememberedBases();
  for (const { projectId, baseRef } of members) {
    if (!projectId) continue;
    if (baseRef) saved[projectId] = baseRef;
    else delete saved[projectId];
  }
  try {
    localStorage.setItem(basesKey, JSON.stringify(saved));
  } catch {}
}

export function restoreBases(names: TaskNames, choices: Choice[], branches: Record<string, string[] | undefined>, saved = rememberedBases()) {
  if (names.base !== undefined) return names;
  const bases = { ...names.bases };
  let changed = false;
  for (const choice of choices) {
    if (choice.kind !== "project" || choice.workspaceId) continue;
    const key = choiceKey(choice);
    const base = saved[choice.projectId];
    if (!base || bases[key] !== undefined || !branches[choice.projectId]?.includes(base)) continue;
    bases[key] = base;
    changed = true;
  }
  return changed ? { ...names, bases } : names;
}
