import { mergeWorkspaceBranch } from "../../features/new-workspace/linked-source";
import { openReviewChanges, reviewNavigationError } from "../../features/new-workspace/review-changes";
import { openNewWorkspace } from "../../shared/commands/new-workspace";
import { t } from "../../shared/i18n/use-translate";
import { getReviewPreferences } from "./preferences";
import { queryClient } from "../../shared/api/query-client";
import { create } from "zustand";
import { api } from "../../shared/api/client";
import { activeSpaceId, outsideActiveSpace, showSpace, spaceAccount, spaceConnected } from "../../entities/space/model/spaces";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { showAdmission } from "../onboarding/admission";
import { openJiraIssue } from "./jira/jira-target";
import { isTaskSource, useRouterStore } from "../../shared/router/hash-router";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { registerJumpTaskSource } from "../../widgets/jump-palette/tasks";

export type Participant = { name?: string; avatarUrl?: string };

export interface Task {
  participants?: Record<string, Participant>;
  targetBranch?: string;
  headSha?: string;
  fork?: boolean;
  created?: string;
  conflicts?: boolean;
  notesCount?: number;
  milestone?: string;
  pipelineId?: number;
  repo?: string;
  author?: string;
  checks?: string;
  reviewers?: string[];
  provider: string;
  projectId: string;
  id: string;
  number: number;
  title: string;
  kind: string;
  state: string;
  assignees: string[] | null;
  labels: string[] | null;
  labelColors?: Record<string, string>;
  body: string;
  url: string;
  updated: string;
  branch?: string;
}
export function issueStateLabel(state: string) {
  if (/^(open|opened)$/i.test(state)) return t("tasks.issue.open", "Open");
  if (/^closed$/i.test(state)) return t("tasks.issue.closed", "Closed");
  return state;
}

export const useTaskDialog = create(() => ({ item: null as Task | null }));
export const openItem = (item: Task) => useTaskDialog.setState({ item });
export const browse = (text: string) => api("terminal/open-link", { text });
export const source = (projectId: string, signal?: AbortSignal) =>
  api<string>("hosted/source", { projectId }, signal);
export const list = (projectId: string, query: string, page: number, signal?: AbortSignal, siteId = "") =>
  api<Task[]>("hosted/tasks", { projectId, query, offset: page, account: { siteId } }, signal);
registerJumpTaskSource({
  async search(query, signal, scope) {
    await new Promise<void>((resolve) => setTimeout(resolve, 200));
    signal.throwIfAborted();
    const space = useSettingsStore.getState().settings.spaces.find((item) => item.id === activeSpaceId());
    const siteId = spaceAccount(space, "Jira");
    const ids = scope.length ? scope : useProjectsStore.getState().ids;
    const rows = await Promise.all([
      ...ids.map(async (id) => {
        const provider = await queryClient.fetchQuery({
          queryKey: ["hosted-source", id],
          queryFn: ({ signal }) => source(id, signal),
          staleTime: 60000,
        });
        signal.throwIfAborted();
        return provider ? list(id, query, 1, signal) : [];
      }),
      ...(!scope.length && spaceConnected(space, "Jira") ? [list("Jira", query, 1, signal, siteId)] : []),
    ]);
    return rows.flat().map((item) => ({
      id: item.url,
      title: item.title,
      detail: item.provider + " " + item.id,
      projectId: item.projectId,
      open() {
        if (item.provider === "Jira") return openJiraIssue({ key: item.id, siteId });
        if (outsideActiveSpace()(item.projectId)) showSpace(useProjectsStore.getState().byId[item.projectId]?.spaceId ?? "");
        const source = isTaskSource(item.provider) ? item.provider : undefined;
        useRouterStore.getState().navigate({ screen: "tasks", source, issues: source !== "Jira" && item.kind === "Issue" });
        openItem(item);
      },
    }));
  },
});

export function openTaskWorkspace(id: string, review?: Task) {
  if (review?.kind === "MR" || review?.kind === "PR") {
    void openReviewChanges(id, review.targetBranch).catch(reviewNavigationError);
    return;
  }
  useRouterStore.getState().navigate({screen:"workspaces", workspaceId:id});
}

export const startTaskWorkspace = (item: Task) => {
  useTaskDialog.setState({ item: null });
  if (item.provider === "GitLab" && item.kind === "MR") {
    openNewWorkspace(item.projectId, item.url, mergeWorkspaceBranch(item), (item.body ?? "").slice(0, 16000), "", {
      repo: item.repo ?? "",
      number: item.number,
      title: item.title,
      sourceBranch: item.branch ?? "",
      targetBranch: item.targetBranch,
      headSha: item.headSha,
    });
    return;
  }
  if (item.kind === "PR" && !item.projectId && URL.canParse(item.url)) {
    showAdmission(
      "clone",
      (project) => startTaskWorkspace({ ...item, projectId: project.id }),
      undefined,
      new URL(item.url).origin + "/" + item.repo + ".git",
    );
    return;
  }
  openNewWorkspace(
    item.projectId === "Jira" ? "" : item.projectId,
    item.url,
    item.provider === "Jira"
      ? getReviewPreferences().jiraCasing === "uppercase"
        ? item.id.toUpperCase()
        : item.id.toLowerCase()
      : item.branch,
    [item.title, item.body].filter(Boolean).join("\n\n").slice(0, 16000),
  );
};
