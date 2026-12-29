import { msg } from "../../../shared/i18n/use-translate";
import { api } from "../../../shared/api/client";
import { type GitState } from "../../../shared/api/query-client";
import type { Diff } from "../../../entities/diff/model/types";

export type FileStageState = "none" | "partial" | "full";

export function getFileStageState(
  gitState: GitState | null | undefined,
  path: string,
): FileStageState {
  if (!gitState) return "none";
  const isStaged = gitState.staged.some((f) => f.path === path);
  const isUnstaged = gitState.unstaged.some((f) => f.path === path);
  if (isStaged && isUnstaged) return "partial";
  if (isStaged) return "full";
  return "none";
}

async function resolveGitState(
  repo: string,
  current?: GitState | null,
): Promise<GitState> {
  if (current && current.repo === repo) return current;
  return api<GitState>("git/state", { repo });
}

export async function stageOrUnstageFile(params: {
  repo: string;
  path: string;
  unstage: boolean;
  expectedMtime?: string;
  gitState?: GitState | null;
}): Promise<{ message: string; state: GitState; undoToken: string }> {
  const state = await resolveGitState(params.repo, params.gitState);
  const mode = params.unstage ? "staged" : "unstaged";
  const preview = await api<Diff>("git/preview", {
    repo: params.repo,
    mode,
    path: params.path,
    expectedHead: state.head,
    expectedIndex: state.indexTree,
    expectedBranch: state.branch,
  });
  const { undoToken } = await api<{ undoToken: string }>("git/index", {
    undoable: true,
    expectedMtime: params.expectedMtime,
    repo: params.repo,
    mode,
    path: params.path,
    hash: preview.hash,
    expectedHead: state.head,
    expectedIndex: state.indexTree,
    expectedBranch: state.branch,
  });
  const nextState = await api<GitState>("git/state", { repo: params.repo });
  const fileName = params.path.split("/").pop() || params.path;
  return {
    message: params.unstage ? msg("Unstaged {{v0}}", { v0: fileName }) : msg("Staged {{v0}}", { v0: fileName }),
    state: nextState,
    undoToken,
  };
}

export async function stageOrUnstageHunk(params: {
  repo: string;
  path: string;
  hunkIndex: number;
  hash?: string;
  mode: string;
  gitState?: GitState | null;
}): Promise<{ message: string; state: GitState; undoToken: string }> {
  const state = await resolveGitState(params.repo, params.gitState);
  const stageMode = params.mode === "staged" ? "staged" : "unstaged";
  const preview = await api<Diff>("git/preview", {
    repo: params.repo,
    mode: stageMode,
    path: params.path,
    expectedHead: state.head,
    expectedIndex: state.indexTree,
    expectedBranch: state.branch,
  });
  if (params.hash && params.hash !== preview.hash) {
    throw new Error(
      msg("This hunk differs from the index preview. Choose Staged only or Unstaged only and review it again."),
    );
  }
  const { undoToken } = await api<{ undoToken: string }>("git/index", {
    undoable: true,
    repo: params.repo,
    mode: stageMode,
    path: params.path,
    hash: preview.hash,
    hunkIndex: params.hunkIndex,
    expectedHead: state.head,
    expectedIndex: state.indexTree,
    expectedBranch: state.branch,
  });
  const nextState = await api<GitState>("git/state", { repo: params.repo });
  return {
    message: stageMode === "staged" ? msg("Hunk unstaged") : msg("Hunk staged"),
    state: nextState,
    undoToken,
  };
}
