import { api } from "../../shared/api/client";
import type { FileEntry } from "../../entities/diff/model/types";
import type { DiskFile } from "../editor/document";

export function diffFilesQuery(ws: string, scope: string) {
  return {
    queryKey: ["combined-diff", ws, scope, "files"],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api<FileEntry[]>("diff/files", { workspaceId: ws, entityId: scope }, signal),
  };
}

export function fileSectionQuery(ws: string, scope: string, path: string, previousPath?: string) {
  return {
    queryKey: ["combined-diff", ws, scope, path, previousPath],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api<{ original: DiskFile; modified: DiskFile }>(
        "diff/section",
        { workspaceId: ws, entityId: scope, path, name: previousPath },
        signal,
      ),
  };
}
