import { create } from "zustand";

export const useNewWorkspaceDialog = create(() => ({
  open: false,
  parentId: "",
  projectId: "",
  initialValue: "",
  initialBranch: "",
  initialNote: "",
  workspaceStatus: "",
}));

export function openNewWorkspace(
  projectId = "",
  initialValue = "",
  initialBranch = "",
  initialNote = "",
  parentId = "",
  workspaceStatus = "",
) {
  useNewWorkspaceDialog.setState({
    open: true,
    parentId,
    projectId,
    initialValue,
    initialBranch,
    initialNote,
    workspaceStatus,
  });
}
