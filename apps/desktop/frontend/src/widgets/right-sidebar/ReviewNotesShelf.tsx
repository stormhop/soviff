import { msg } from "../../shared/i18n/use-translate";
import { useState } from "react";
import { ChevronDown, ChevronRight, Copy, MessageSquare, MoreHorizontal, Trash2 } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "../../shared/api/client";
import { copyText } from "../../shared/lib/clipboard";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../shared/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../shared/ui/dropdown-menu";
import { Button } from "../../shared/ui/button";
import { fileDiffEntity } from "../diff/file-diff-entity";
import { formatNotes, type Note } from "../diff/review";
import { openSidebarTab } from "./tabs";

export type WorkspaceNote = Note & { entityId: string };

export function ReviewNotesShelf({
  ws,
  notes,
  expanded,
  onExpand,
  onError,
}: {
  ws: string;
  notes: WorkspaceNote[];
  expanded: boolean;
  onExpand: (value: boolean) => void;
  onError: (message: string) => void;
}) {
  const client = useQueryClient();
  const [clear, setClear] = useState<WorkspaceNote[]>();
  const fail = (error: unknown) => onError(error instanceof Error ? error.message : String(error));
  async function remove(items: WorkspaceNote[]) {
    setClear(undefined);
    try {
      for (const note of items)
        await api("diff/comment", {
          workspaceId: ws,
          entityId: note.entityId,
          action: "delete",
          comment: { id: note.id },
        });
    } catch (error) {
      fail(error);
    } finally {
      void client.invalidateQueries({ queryKey: ["workspace-review-notes", ws] });
      void client.invalidateQueries({ queryKey: ["diff-comments", ws] });
    }
  }
  return (
    <div className="scm-notes">
      <div className="scm-notes-header">
        <button aria-expanded={expanded} onClick={() => onExpand(!expanded)}>
          <MessageSquare />{msg("Notes ")}<span>{notes.length}</span>
          {expanded ? <ChevronDown /> : <ChevronRight />}
        </button>
        <button
          aria-label={msg("Copy all notes to clipboard")}
          onClick={() => void copyText(formatNotes(notes)).catch(fail)}
        >
          <Copy />
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button aria-label={msg("More note actions")}>
              <MoreHorizontal />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" density="compact" className="scm-menu">
            <DropdownMenuItem variant="destructive" onSelect={() => setClear([...notes])}>
              <Trash2 />{msg("Clear all notes…")}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {expanded && (
        <div className="scm-notes-list">
          {notes.map((note) => (
            <div key={note.id}>
              <button
                onClick={() =>
                  void openSidebarTab(
                    ws,
                    "diff",
                    fileDiffEntity(note.entityId, note.path),
                    note.path.split("/").at(-1)!,
                    false,
                    false,
                    { line: note.start },
                  ).catch(fail)
                }
              >
                <small>
                  {note.path} · {note.start}
                </small>
                <span>{note.body}</span>
              </button>
              <button
                aria-label={msg("Delete note on ") + note.path + msg(" line ") + note.start}
                onClick={() => void remove([note])}
              >
                <Trash2 />
              </button>
            </div>
          ))}
        </div>
      )}
      <Dialog
        open={!!clear}
        onOpenChange={(open) => {
          if (!open) setClear(undefined);
        }}
      >
        <DialogContent size="form">
          <DialogTitle>{msg("Clear all notes?")}</DialogTitle>
          <DialogDescription>{msg("Remove ")}{clear?.length}{msg(" review notes from this workspace.")}</DialogDescription>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setClear(undefined)}>{msg("Cancel")}</Button>
            <Button variant="destructive" onClick={() => clear && void remove(clear)}>{msg("Clear notes")}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
