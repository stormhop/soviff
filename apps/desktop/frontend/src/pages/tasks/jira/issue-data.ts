import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, type InfiniteData, type QueryClient, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useTaskWorkspaces } from "../use-task-workspaces";
import { useThreadList } from "../../../entities/session/model/thread-list";
import type { Thread } from "../../../entities/session/model/types";
import { msg } from "../../../shared/i18n/use-translate";
import { jiraApi } from "./api";
import type { JiraBoardIssues, JiraIssue, JiraIssueUpdate, JiraWorklog, JiraWorklogPeriod } from "./types";

export type JiraIssueTarget = Pick<JiraIssue, "key" | "siteId">;

export const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export const sameIssue = (a: JiraIssueTarget, b: JiraIssueTarget) =>
  a.key === b.key && (a.siteId ?? "") === (b.siteId ?? "");

type IssuePage = JiraIssue[] | { issues: JiraIssue[]; next: Record<string, string> };

export function patchIssue(client: QueryClient, target: JiraIssueTarget, patch: Partial<JiraIssue>) {
  const update = (issue: JiraIssue) => (sameIssue(issue, target) ? { ...issue, ...patch } : issue);
  client.setQueriesData<JiraBoardIssues>({ queryKey: ["jira-board-issues"] }, (data) =>
    data && { ...data, issues: data.issues.map(update) });
  const since = patch.statusSince;
  if (since)
    client.setQueriesData<Record<string, string>>({ queryKey: ["jira-board-times", target.siteId ?? ""] }, (times) =>
      times && { ...times, [target.key]: since });
  client.setQueriesData<InfiniteData<IssuePage>>({ queryKey: ["jira-issues"] }, (data) =>
    data && {
      ...data,
      pages: data.pages.map((page) =>
        Array.isArray(page) ? page.map(update) : { ...page, issues: page.issues.map(update) }),
    });
  client.setQueriesData<JiraIssue[]>({ queryKey: ["jira-subtasks"] }, (data) => data?.map(update));
  client.setQueriesData<JiraIssue>({ queryKey: ["jira-issue-detail"] }, (issue) => issue && update(issue));
}

export function rankIssue(client: QueryClient, target: JiraIssueTarget, before?: string, after?: string) {
  client.setQueriesData<JiraBoardIssues>({ queryKey: ["jira-board-issues"] }, (data) => {
    const moved = data?.issues.find((issue) => sameIssue(issue, target));
    if (!data || !moved) return data;
    const issues = data.issues.filter((issue) => issue !== moved);
    const at = issues.findIndex((issue) => sameIssue(issue, { key: before ?? after ?? "", siteId: target.siteId }));
    if (at < 0) return data;
    issues.splice(before ? at : at + 1, 0, moved);
    return { ...data, issues };
  });
}

export function dropWorklog(client: QueryClient, id: string) {
  client.setQueriesData<JiraWorklogPeriod>({ queryKey: ["jira-worklogs"] }, (data) =>
    data && { ...data, worklogs: data.worklogs.filter((entry) => entry.id !== id) });
  client.setQueriesData<JiraWorklog[]>({ queryKey: ["jira-issue-worklogs"] }, (data) =>
    data?.filter((entry) => entry.id !== id));
}

export function refreshIssue(client: QueryClient, target?: JiraIssueTarget) {
  const lists = ["jira-board-issues", "jira-board-totals", "jira-board-times", "jira-issues", "jira-subtasks"].map((key) => client.invalidateQueries({ queryKey: [key] }));
  const own = target
    ? ["jira-issue-detail", "jira-transitions"].map((key) =>
        client.invalidateQueries({ queryKey: [key, target.siteId ?? "", target.key] }))
    : [];
  return Promise.all([...lists, ...own]);
}

export function refreshWorklogs(client: QueryClient) {
  return Promise.all(
    ["jira-worklogs", "jira-issue-worklogs", "jira-issue-detail"].map((key) =>
      client.invalidateQueries({ queryKey: [key] })),
  );
}

export type JiraMutate = (
  field: string,
  updates: JiraIssueUpdate,
  optimistic?: Partial<JiraIssue>,
) => Promise<{ ok: boolean; error?: string }>;

export function useJiraIssue(target: JiraIssueTarget, initial?: JiraIssue) {
  const client = useQueryClient();
  const siteId = target.siteId ?? "";
  const [pendingField, setPendingField] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  const detail = useQuery({
    queryKey: ["jira-issue-detail", siteId, target.key],
    staleTime: 10_000,
    refetchInterval: pendingField ? false : 60_000,
    queryFn: ({ signal }) => jiraApi.getIssue(target.key, target.siteId, signal),
  });
  const comments = useQuery({
    queryKey: ["jira-issue-comments", siteId, target.key],
    staleTime: 10_000,
    refetchInterval: pendingField ? false : 60_000,
    queryFn: ({ signal }) => jiraApi.listComments(target.key, target.siteId, signal),
  });
  const mutate: JiraMutate = async (field, updates, patch) => {
    const issue = detail.data;
    if (!issue || pendingField) return { ok: false, error: msg("Another issue change is in progress.") };
    setPendingField(field);
    if (patch) patchIssue(client, target, patch);
    try {
      const result = await jiraApi.updateIssue(target.key, updates, target.siteId);
      if (!result.ok) throw new Error(result.error || msg("Failed to update Jira issue."));
      return { ok: true };
    } catch (error) {
      const raw = error instanceof Error ? error.message : String(error);
      const message = raw === "The description changed in Jira. Reload it before saving." ? msg("The description changed in Jira. Reload it before saving.") : raw;
      if (patch) patchIssue(client, target, issue);
      toast.error(message);
      return { ok: false, error: message };
    } finally {
      void refreshIssue(client, target);
      if (alive.current) setPendingField(null);
    }
  };
  return { issue: detail.data ?? initial, detail, comments, pendingField, mutate };
}

export function useMyself(siteId?: string) {
  return useQuery({
    queryKey: ["jira-myself", siteId ?? ""],
    staleTime: 3_600_000,
    queryFn: ({ signal }) => jiraApi.myself(siteId, signal),
  }).data;
}

export function linkedChats(threads: readonly Thread[], target: JiraIssueTarget) {
  return threads.filter((thread) =>
    !thread.archived && thread.issue?.key === target.key &&
    (!thread.issue.siteId || !target.siteId || thread.issue.siteId === target.siteId));
}

export function useIssueChats() {
  const { threads } = useThreadList();
  const workspaces = useTaskWorkspaces();
  return useMemo(() => {
    const visible = new Set(workspaces.map((ws) => ws.id));
    const byKey = new Map<string, Thread[]>();
    const linked = Object.values(threads)
      .filter((thread) => thread.issue && !thread.archived && thread.workspaceId && visible.has(thread.workspaceId))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    for (const thread of linked) {
      const key = thread.issue!.key;
      byKey.set(key, [...(byKey.get(key) ?? []), thread]);
    }
    return (target: JiraIssueTarget) => linkedChats(byKey.get(target.key) ?? [], target);
  }, [threads, workspaces]);
}
