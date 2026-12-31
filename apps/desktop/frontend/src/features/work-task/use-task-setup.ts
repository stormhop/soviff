import { useEffect, useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { previewTask, taskBranches, taskError, type TaskBranchList, type TaskIssue } from "../../shared/api/work-tasks";
import type { Choice } from "./selection";
import { canNameTask, knownMembers, type TaskNames } from "./task-names";

export type TaskSetup = ReturnType<typeof useTaskSetup>;

export function useTaskSetup({ names, choices, prompt = "", issue, spaceId, taskId, enabled = true }: {
  names: TaskNames;
  choices: Choice[];
  prompt?: string;
  issue?: TaskIssue;
  spaceId: string;
  taskId?: string;
  enabled?: boolean;
}) {
  const projects = useProjectsStore((state) => state.byId);
  const ids = enabled ? choices.flatMap((choice) => (choice.kind === "project" && !choice.workspaceId ? [choice.projectId] : [])) : [];
  const local = useQueries({
    queries: ids.map((id) => ({
      queryKey: ["task-branches", id, "local"],
      queryFn: ({ signal }: { signal: AbortSignal }) => taskBranches(id, false, signal),
      retry: false,
    })),
  });
  const remote = useQueries({
    queries: ids.map((id) => ({
      queryKey: ["task-branches", id, "remote"],
      queryFn: ({ signal }: { signal: AbortSignal }) => taskBranches(id, true, signal),
      staleTime: 5 * 60_000,
      retry: false,
    })),
  });
  const lists: Record<string, TaskBranchList | undefined> = {};
  ids.forEach((id, index) => { lists[id] = remote[index]?.data ?? local[index]?.data; });
  const refreshed = remote.map((query) => query.dataUpdatedAt).join();
  const outdated = ids.filter((_, index) => remote[index]?.isError || remote[index]?.data?.error).map((id) => projects[id]?.displayName ?? "");

  const key = JSON.stringify({
    id: taskId,
    name: names.name.trim(),
    branchName: names.branch.trim(),
    prompt: prompt.trim().split("\n")[0].slice(0, 200),
    members: knownMembers(choices, names),
    issue,
    spaceId,
  });
  const [settled, setSettled] = useState(key);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(key), 300);
    return () => window.clearTimeout(timer);
  }, [key]);
  const plan = useQuery({
    queryKey: ["task-preview", settled, refreshed],
    queryFn: ({ signal }) => previewTask(JSON.parse(settled), signal),
    enabled: enabled && choices.length > 0,
    retry: false,
    gcTime: 0,
    staleTime: 0,
    placeholderData: (previous) => previous,
  });
  const members = Object.fromEntries((plan.data?.members ?? []).map((member) => [member.projectId, member]));
  const broken = ids.map((id) => members[id]).find((member) => member?.error);
  const error = !choices.length ? "" : plan.isError ? taskError(plan.error)
    : broken ? taskError((projects[broken.projectId]?.displayName ?? "") + ": " + broken.error) : "";
  const typed = names.branch.trim();
  const named = !!issue || !!taskId || canNameTask(names, prompt);
  const suggest = (branch?: string) => (typed && !typed.endsWith("/") ? typed : named ? branch : branch?.replace(/[^/]*$/, "…"));
  return { lists, refreshing: remote.some((query) => query.isFetching), outdated, members, suggest, branch: suggest(plan.data?.branch), error };
}
