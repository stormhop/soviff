import { useCallback, useState } from "react";
import { useWorkspaceStore } from "../../../entities/workspace/model/workspace-store";
import { api } from "../../../shared/api/client";
import {
  invalidateRepoQueries,
  queryClient,
  queryKeys,
  type GitState,
} from "../../../shared/api/query-client";
import type { Diff, Snapshot } from "../../../entities/diff/model/types";

export type FileStageState = "none" | "partial" | "full";

export function getFileStageState(gitState: GitState | null | undefined, path: string): FileStageState {
  if (!gitState) return "none";
  const isStaged = gitState.staged.some((f) => f.path === path);
  const isUnstaged = gitState.unstaged.some((f) => f.path === path);
  if (isStaged && isUnstaged) return "partial";
  if (isStaged) return "full";
  return "none";
}

async function resolveGitState(repo: string, current?: GitState | null): Promise<GitState> {
  if (current && current.repo === repo) return current;
  return api<GitState>("git/state", { repo });
}

export async function stageOrUnstageFile(params: {
  repo: string;
  path: string;
  unstage: boolean;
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
    message: params.unstage ? `Unstaged ${fileName}` : `Staged ${fileName}`,
    state: nextState,
    undoToken,
  };
}

export async function stageAllUnstagedFiles(params: {
  repo: string;
  gitState?: GitState | null;
}): Promise<{ count: number; message: string; state: GitState }> {
  let current = await resolveGitState(params.repo, params.gitState);
  const targets = current.unstaged.map((f) => f.path);
  for (const path of targets) {
    const preview = await api<Diff>("git/preview", {
      repo: params.repo,
      mode: "unstaged",
      path,
      expectedHead: current.head,
      expectedIndex: current.indexTree,
      expectedBranch: current.branch,
    });
    await api("git/index", {
      repo: params.repo,
      mode: "unstaged",
      path,
      hash: preview.hash,
      expectedHead: current.head,
      expectedIndex: current.indexTree,
      expectedBranch: current.branch,
    });
    current = await api<GitState>("git/state", { repo: params.repo });
  }
  return {
    count: targets.length,
    message: `Staged ${targets.length} file${targets.length === 1 ? "" : "s"}`,
    state: current,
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
      "This hunk differs from the index preview. Choose Staged only or Unstaged only and review it again.",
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
    message: stageMode === "staged" ? "Hunk unstaged" : "Hunk staged",
    state: nextState,
    undoToken,
  };
}

function presentUndo(repo: string, token: string, route: string, message: string, restored: string) {
  const ws = useWorkspaceStore.getState();
  let restoring = false;
  ws.addUndoToast({
    id: token,
    text: message,
    actionLabel: "Undo",
    onAction: async () => {
      if (restoring) return;
      restoring = true;
      try {
        await api(route, { repo, undoToken: token });
        ws.dismissUndoToast(token);
        ws.setToast(restored);
        invalidateRepoQueries(repo);
      } catch (error) {
        ws.setToast(error instanceof Error ? error.message : String(error));
      } finally {
        restoring = false;
      }
    },
  });
}

export function useGitIndexActions(
  repo: string,
  options?: {
    onToast?: (msg: string) => void;
    onError?: (err: string) => void;
  },
) {
  const [busy, setBusy] = useState(false);

  const toggleFile = useCallback(
    async (path: string, gitState?: GitState | null, forceUnstage?: boolean) => {
      if (!repo || busy) return;
      setBusy(true);
      options?.onError?.("");
      let previous: GitState | undefined;
      try {
        const current = await resolveGitState(
          repo,
          gitState ?? queryClient.getQueryData<GitState>(queryKeys.gitState(repo)),
        );
        const unstage = forceUnstage ?? getFileStageState(current, path) === "full";
        previous = current;
        const entry = [...current.unstaged, ...current.staged].find((f) => f.path === path);
        if (entry) {
          const staged = current.staged.filter((f) => f.path !== path);
          const unstaged = current.unstaged.filter((f) => f.path !== path);
          (unstage ? unstaged : staged).push(entry);
          queryClient.setQueryData(queryKeys.gitState(repo), { ...current, staged, unstaged });
        }
        const result = await stageOrUnstageFile({ repo, path, unstage, gitState: current });
        queryClient.setQueryData(queryKeys.gitState(repo), result.state);
        presentUndo(repo, result.undoToken, "git/index/undo", result.message, `Restored staging for ${path}`);
        invalidateRepoQueries(repo);
      } catch (e) {
        if (previous) queryClient.setQueryData(queryKeys.gitState(repo), previous);
        invalidateRepoQueries(repo);
        options?.onError?.(e instanceof Error ? e.message : String(e));
      } finally {
        setBusy(false);
      }
    },
    [repo, busy, options?.onToast, options?.onError],
  );

  const stageAll = useCallback(
    async (gitState?: GitState | null) => {
      if (!repo || busy) return;
      const current = gitState ?? queryClient.getQueryData<GitState>(queryKeys.gitState(repo));
      if (!current?.unstaged.length) return;
      setBusy(true);
      options?.onError?.("");
      const staged = new Map(current.staged.map((file) => [file.path, file]));
      for (const file of current.unstaged) staged.set(file.path, file);
      queryClient.setQueryData(queryKeys.gitState(repo), {
        ...current,
        staged: [...staged.values()],
        unstaged: [],
      });
      try {
        const result = await stageAllUnstagedFiles({ repo, gitState: current });
        queryClient.setQueryData(queryKeys.gitState(repo), result.state);
        options?.onToast?.(result.message);
        invalidateRepoQueries(repo);
      } catch (e) {
        queryClient.setQueryData(queryKeys.gitState(repo), current);
        invalidateRepoQueries(repo);
        options?.onError?.(e instanceof Error ? e.message : String(e));
      } finally {
        setBusy(false);
      }
    },
    [repo, busy, options?.onToast, options?.onError],
  );

  const toggleHunk = useCallback(
    async (path: string, hunkIndex: number, mode: string, gitState?: GitState | null, hash?: string) => {
      if (!repo || busy) return;
      setBusy(true);
      options?.onError?.("");
      const current = gitState ?? queryClient.getQueryData<GitState>(queryKeys.gitState(repo));
      const target = mode === "staged" ? "unstaged" : "staged";
      const source = mode === "staged" ? "staged" : "unstaged";
      const file = current?.[source].find((f) => f.path === path);
      if (current && file) {
        const entry = queryClient
          .getQueriesData<Diff>({ queryKey: ["diff", repo, mode] })
          .find(([key, data]) => key[5] === path && data?.hash === hash)?.[1];
        const wholeFile = entry?.lines.filter((line) => line.kind === "hunk").length === 1;
        const to = current[target].some((f) => f.path === path)
          ? current[target]
          : [...current[target], file];
        queryClient.setQueryData(queryKeys.gitState(repo), {
          ...current,
          [source]: wholeFile ? current[source].filter((f) => f.path !== path) : current[source],
          [target]: to,
        });
      }
      try {
        const result = await stageOrUnstageHunk({
          repo,
          path,
          hunkIndex,
          mode,
          hash,
          gitState: current,
        });
        queryClient.setQueryData(queryKeys.gitState(repo), result.state);
        presentUndo(repo, result.undoToken, "git/index/undo", result.message, `Restored staging for ${path}`);
        invalidateRepoQueries(repo);
      } catch (e) {
        if (current) queryClient.setQueryData(queryKeys.gitState(repo), current);
        invalidateRepoQueries(repo);
        options?.onError?.(e instanceof Error ? e.message : String(e));
      } finally {
        setBusy(false);
      }
    },
    [repo, busy, options?.onToast, options?.onError],
  );

  async function discard(path: string, mode: string, hash: string, hunkIndex?: number) {
    if (!hash || !repo || busy) return;
    setBusy(true);
    const ws = useWorkspaceStore.getState();
    const previous =
      hunkIndex === undefined
        ? queryClient.getQueriesData<Snapshot>({ queryKey: ["status", repo, mode] })
        : [];
    for (const [key, snapshot] of previous) {
      if (snapshot)
        queryClient.setQueryData(key, { ...snapshot, files: snapshot.files.filter((f) => f.path !== path) });
    }
    try {
      const { undoToken } = await api<{ undoToken: string }>("git/discard", {
        repo,
        mode: mode === "task" ? "working" : mode,
        path,
        hash,
        hunkIndex,
      });
      invalidateRepoQueries(repo);
      presentUndo(
        repo,
        undoToken,
        "git/discard/undo",
        hunkIndex === undefined ? `Discarded ${path}` : `Discarded hunk in ${path}`,
        `Restored ${path}`,
      );
    } catch (error) {
      for (const [key, snapshot] of previous) queryClient.setQueryData(key, snapshot);
      invalidateRepoQueries(repo);
      ws.setToast(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  return { busy, toggleFile, stageAll, toggleHunk, discard };
}
