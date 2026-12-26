import { create } from "zustand";

export type MergeWorkspaceSource = {
  repo: string;
  number: number;
  title: string;
  sourceBranch: string;
  targetBranch?: string;
  headSha?: string;
};

export const useNewWorkspaceDialog = create(() => ({
  open: false,
  parentId: "",
  projectId: "",
  initialValue: "",
  initialBranch: "",
  initialNote: "",
  mergeRequest: undefined as MergeWorkspaceSource | undefined,
}));

export function openNewWorkspace(
  projectId = "",
  initialValue = "",
  initialBranch = "",
  initialNote = "",
  parentId = "",
  mergeRequest?: MergeWorkspaceSource,
) {
  useNewWorkspaceDialog.setState({
    open: true,
    parentId,
    projectId,
    initialValue,
    initialBranch,
    initialNote,
    mergeRequest,
  });
}
