import { getReviewPreferences } from "./preferences";
import { queryClient } from "../../shared/api/query-client";
import { create } from "zustand";
import { api } from "../../shared/api/client";
import { useRouterStore } from "../../shared/router/hash-router";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { registerJumpTaskSource } from "../../widgets/jump-palette/tasks";

export interface Task {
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
  body: string;
  url: string;
  updated: string;
  branch?: string;
}
export const useTaskDialog = create(() => ({ item: null as Task | null }));
export const openItem = (item: Task) => useTaskDialog.setState({ item });
export const browse = (text: string) => api("terminal/open-link", { text });
export const source = (projectId: string, signal?: AbortSignal) =>
  api<string>("hosted/source", { projectId }, signal);
export const list = (
  projectId: string,
  query: string,
  page: number,
  signal?: AbortSignal,
) => api<Task[]>("hosted/tasks", { projectId, query, offset: page }, signal);
registerJumpTaskSource({
  async search(query, signal, scope) {
    await new Promise<void>((resolve) => setTimeout(resolve, 200));
    signal.throwIfAborted();
    const ids = scope.length
      ? scope
      : [...useProjectsStore.getState().ids, "Linear", "Jira"];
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
