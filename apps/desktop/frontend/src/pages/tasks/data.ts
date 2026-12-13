import { openNewWorkspace } from "../../shared/commands/new-workspace";
import { t } from "../../shared/i18n/use-translate";
import { getReviewPreferences } from "./preferences";
import { queryClient } from "../../shared/api/query-client";
import { create } from "zustand";
import { api } from "../../shared/api/client";
import { useRouterStore } from "../../shared/router/hash-router";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { registerJumpTaskSource } from "../../widgets/jump-palette/tasks";

export interface Task {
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
export const list = (projectId: string, query: string, page: number, signal?: AbortSignal) =>
  api<Task[]>("hosted/tasks", { projectId, query, offset: page }, signal);
registerJumpTaskSource({
  async search(query, signal, scope) {
    await new Promise<void>((resolve) => setTimeout(resolve, 200));
    signal.throwIfAborted();
    const ids = scope.length ? scope : [...useProjectsStore.getState().ids, "Jira"];
    const rows = await Promise.all(
      ids.map(async (id) => {
        const provider = await queryClient.fetchQuery({
          queryKey: ["hosted-source", id],
          queryFn: ({ signal }) => source(id, signal),
          staleTime: 60000,
        });
        signal.throwIfAborted();
        return provider && getReviewPreferences().sources[provider] !== false
          ? list(id, query, 1, signal)
          : [];
      }),
    );
    return rows.flat().map((item) => ({
      id: item.url,
      title: item.title,
      detail: item.provider + " " + item.id,
      projectId: item.projectId,
      open() {
        useRouterStore.getState().navigate({ screen: "tasks" });
        openItem(item);
      },
    }));
  },
});

export const startTaskWorkspace = (item: Task) => {
  useTaskDialog.setState({ item: null });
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
