import { useEffect, useEffectEvent, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { FileEntry } from "../../entities/diff/model/types";
import { api } from "../../shared/api/client";
import { isEditableFileDiffScope } from "./file-diff-entity";
import { fileSectionQuery } from "./file-section-query";
import type { Note } from "./review";

export function useSectionNotes(ws: string, entity: string, files?: FileEntry[]) {
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ["diff-comments", ws, entity],
    queryFn: () => api<Note[]>("diff/comments", { workspaceId: ws, entityId: entity }),
  });
  const result = useMemo(() => {
    const notesByPath = new Map<string, Note[]>();
    let openNotes = 0;
    for (const note of data ?? []) {
      const group = notesByPath.get(note.path) ?? [];
      group.push(note);
      notesByPath.set(note.path, group);
      if (note.status !== "resolved") openNotes++;
    }
    return { notesByPath, openNotes };
  }, [data]);
  const affected = useEffectEvent((paths: Set<string>) => {
    if (!result.notesByPath.size) return [];
    return files?.filter((file) => result.notesByPath.has(file.path) &&
      (paths.has(".") || paths.has(file.path) || [...paths].some((path) => file.path.startsWith(path + "/")))) ?? [];
  });
  useEffect(() => {
    if (!isEditableFileDiffScope(entity)) return;
    let active = true;
    let timer: number | undefined;
    const pending = new Set<string>();
    const refresh = async () => {
      const files = affected(pending);
      pending.clear();
      for (const file of files) {
        if (!active) return;
        await qc.prefetchQuery({
          ...fileSectionQuery(ws, entity, file.path, file.previousPath),
          staleTime: 15000,
        });
      }
    };
    const changed = (event: Event) => {
      const { workspaceId, paths } = (event as CustomEvent).detail;
      if (workspaceId !== ws || !paths?.length) return;
      for (const path of paths) pending.add(path);
      window.clearTimeout(timer);
      timer = window.setTimeout(refresh, 90);
    };
    window.addEventListener("workspace-fs-changed", changed);
    return () => {
      active = false;
      window.clearTimeout(timer);
      window.removeEventListener("workspace-fs-changed", changed);
    };
  }, [qc, ws, entity]);
  return result;
}
