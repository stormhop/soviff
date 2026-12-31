import type { Workspace } from "../../entities/workspace/model/generated-workspace";
import { api } from "../../shared/api/client";
import type { GitState } from "../../shared/api/query-client";

export type PublishPlan = { id: string; files: number; commits: number; reason?: string; state?: GitState };

const request = <T,>(workspace: Workspace, route: string, data: object = {}, signal?: AbortSignal) =>
  api<T>("git/" + route, { repo: workspace.path, workspaceId: workspace.id, ...data }, signal);

const expected = (state: GitState) => ({ expectedHead: state.head, expectedBranch: state.branch, expectedIndex: state.indexTree });

const publishRemote = (state: GitState) =>
  state.preferredRemote || state.upstreamRemote || (state.remotes.length === 1 ? state.remotes[0] : "");

export const publishable = (plan?: PublishPlan) => !!plan && !plan.reason && plan.files + plan.commits > 0;

export async function planPublish(workspace: Workspace, signal?: AbortSignal): Promise<PublishPlan> {
  const plan: PublishPlan = { id: workspace.id, files: 0, commits: 0 };
  try {
    const state = await request<GitState>(workspace, "state", {}, signal);
    plan.state = state;
    plan.files = new Set([...state.staged, ...state.unstaged].map((file) => file.path)).size + (state.hiddenFiles ?? 0);
    const published = !!state.upstreamBranch && !state.upstreamGone;
    plan.commits = published
      ? state.ahead ?? 0
      : (await request<{ ahead: number }>(workspace, "history", { base: workspace.baseRef ?? "" }, signal)).ahead;
    if (Object.keys(state.conflictFiles ?? {}).length) plan.reason = "Resolve conflicts before committing";
    else if (!state.branch) plan.reason = "Check out a branch in this worktree first";
    else if (!state.remoteURLs[publishRemote(state)]?.length) plan.reason = "This repository has no server to push to";
    else if (published && state.behind) plan.reason = "The server has new commits. Sync this branch first";
  } catch (error) {
    if (signal?.aborted) throw error;
    plan.reason = error instanceof Error ? error.message : String(error);
  }
  return plan;
}

export async function publishRepository(workspace: Workspace, plan: PublishPlan, message: string) {
  let state = plan.state!;
  if (plan.files) {
    if (state.unstaged.length || state.hiddenFiles) {
      await request(workspace, "stage-all", expected(state));
      const next = await request<GitState>(workspace, "state");
      if (next.head !== state.head || next.branch !== state.branch) throw new Error("The branch changed. Check it and try again");
      state = next;
    }
    if (state.staged.length) {
      const committed = await request<{ head?: string }>(workspace, "commit", { ...expected(state), message });
      state = committed.head ? { ...state, head: committed.head } : await request<GitState>(workspace, "state");
    }
  }
  const remote = publishRemote(state);
  await request(workspace, "push", {
    ...expected(state),
    remote,
    destination: (remote === state.upstreamRemote && state.upstreamBranch) || state.branch,
    expectedRemoteURLs: state.remoteURLs[remote],
  });
}
