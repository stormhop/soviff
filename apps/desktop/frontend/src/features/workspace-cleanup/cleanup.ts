import { create } from "zustand";
import type { Workspace } from "../../entities/workspace/model/generated-workspace";

export type PreservedBranch = {
  id: string;
  name: string;
  repository: string;
  head: string;
};
export type Operation = "archive" | "delete" | "cleanup" | "preview";
type Target = { operation: Operation; ids: string[] };
export const useCleanupDialog = create<{
  target?: Target;
  branches?: PreservedBranch[];
}>(() => ({}));
export const openCleanup = (
  operation: Operation = "cleanup",
  ids: string[] = [],
) => useCleanupDialog.setState({ target: { operation, ids } });
export const closeCleanup = () =>
  useCleanupDialog.setState({ target: undefined });
export type Row = {
  workspace: Workspace;
  repository: string;
  changes: string[] | null;
  ignored: string[] | null;
  children: string[];
  submodules: string[] | null;
  blockers: string[] | null;
  ahead: number;
  behind: number;
  unknown?: string;
  archiveScript?: string;
  archiveFile?: string;
  archiveHash?: string;
  archiveTrusted?: boolean;
};
export type Plan = { rows: Row[]; token: string };
export const deletable = (r: Row) => !r.blockers?.length && !r.unknown;
export const safe = (r: Row) =>
  !r.workspace.isArchived &&
  !r.unknown &&
  !r.changes?.length &&
  !r.ignored?.length &&
  !r.submodules?.length &&
  !r.ahead &&
  !r.blockers?.length;
