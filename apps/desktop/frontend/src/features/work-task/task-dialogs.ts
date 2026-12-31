import { create } from "zustand";

export type TaskDialog =
  | { kind: "add"; taskId: string }
  | { kind: "delete"; taskId: string; finish?: boolean }
  | { kind: "publish"; taskId: string }
  | { kind: "rename"; taskId: string }
  | { kind: "local"; ids: string[] }
  | { kind: "worktree"; workspaceId: string };

export const useTaskDialog = create<{ dialog?: TaskDialog }>(() => ({}));
export const openTaskDialog = (dialog: TaskDialog) => useTaskDialog.setState({ dialog });
export const closeTaskDialog = () => useTaskDialog.setState({ dialog: undefined });
