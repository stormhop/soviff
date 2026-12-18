import { useQueryClient } from "@tanstack/react-query";
import { Check, CornerDownLeft, Reply, RotateCcw, Trash2 } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Markdown from "react-markdown";
import { createStore, useStore } from "zustand";
import { api } from "../../shared/api/client";
import { msg } from "../../shared/i18n/use-translate";
import { Button } from "../../shared/ui/button";
import { Hint } from "../../shared/ui/Hint";
import type { Anchor } from "../editor/DiffSurface";
import type { monaco } from "../editor/monaco";
import { NoteZone } from "./NoteZone";
import { originalNotePosition, type Note } from "./review";

type NoteDraft = {
  anchor: Anchor;
  reply?: string;
  body: string;
  saving?: boolean;
  error?: string;
};

export function createNoteDrafts() {
  return createStore<ReadonlyMap<string, NoteDraft>>(() => new Map());
}

function lineLabel(anchor: Anchor) {
  return anchor.start === anchor.end
    ? msg("Line {{line}}", { line: anchor.start })
    : msg("Lines ") + anchor.start + "–" + anchor.end;
}

function resizeNoteInput(field: HTMLTextAreaElement) {
  field.style.height = "0px";
  field.style.height = field.scrollHeight + 2 + "px";
}

function NoteForm({ draft, write, cancel, submit }: {
  draft: NoteDraft;
  write: (body: string) => void;
  cancel: (restoreFocus: boolean) => void;
  submit: () => void;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  const { body, saving, reply, anchor, error } = draft;
  useLayoutEffect(() => {
    resizeNoteInput(input.current!);
  }, [body]);
  useLayoutEffect(() => {
    const field = input.current!;
    if (field.closest(".diff-detached-notes")) field.focus();
    let width = field.clientWidth;
    const observer = new ResizeObserver(() => {
      if (width === field.clientWidth) return;
      width = field.clientWidth;
      resizeNoteInput(field);
    });
    observer.observe(field);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (saving || body.trim()) return;
    const outside = (event: PointerEvent) => {
      if (!(event.target instanceof Element) || event.target.closest(".diff-add-note-btn")) return;
      if (!input.current?.closest(".review-note")?.contains(event.target)) cancel(false);
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [body, saving, cancel]);
  return (
    <div
      className="review-note diff-note-draft"
      role="region"
      aria-label={lineLabel(anchor)}
      onMouseDown={(e) => e.stopPropagation()}
      onMouseUp={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Escape") {
          e.preventDefault();
          cancel(true);
        } else if (e.target === input.current && e.key === "Enter" && !e.altKey && (!e.shiftKey || e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          submit();
        }
      }}
    >
      <div className="diff-note-label">{lineLabel(anchor)}</div>
      <textarea
        ref={input}
        aria-label={msg("Review note")}
        placeholder={reply ? msg("Write a reply…") : msg("Add a note for the agent")}
        rows={3}
        value={body}
        readOnly={saving}
        onChange={(e) => write(e.target.value)}
      />
      {error && <div role="alert">{error}</div>}
      <div className="diff-note-footer">
        <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={() => cancel(true)}>{msg("Cancel")}</Button>
        <Button type="button" size="sm" disabled={saving || !body.trim()} onClick={submit}>
          {saving ? msg("Saving…") : reply ? msg("Reply") : msg("Add note")}
          {!saving && <CornerDownLeft className="size-3 opacity-70" />}
        </Button>
      </div>
    </div>
  );
}

export function useDiffNotes(
  ws: string,
  entity: string,
  path: string,
  notes: Note[],
  split: boolean,
  onError: (message: string) => void,
  sharedDrafts?: ReturnType<typeof createNoteDrafts>,
) {
  const qc = useQueryClient();
  const [editor, setEditor] = useState<monaco.editor.IStandaloneDiffEditor | null>(null);
  const drafts = useMemo(() => sharedDrafts ?? createNoteDrafts(), [sharedDrafts, ws, entity, path]);
  const draft = useStore(drafts, (state) => state.get(path));
  const focus = useRef(false);
  const pane = (anchor: Anchor) => anchor.side === "original" && split
    ? editor?.getOriginalEditor() : editor?.getModifiedEditor();
  const update = (next?: NoteDraft) => {
    const entries = new Map(drafts.getState());
    if (next) entries.set(path, next);
    else entries.delete(path);
    drafts.setState(entries, true);
  };
  const open = (anchor: Anchor, reply?: string) => {
    if (draft?.saving) return;
    if (draft && draft.reply === reply && draft.anchor.side === anchor.side &&
        draft.anchor.start === anchor.start && draft.anchor.end === anchor.end) {
      pane(anchor)?.getDomNode()?.querySelector<HTMLTextAreaElement>(".diff-note-draft textarea")?.focus({ preventScroll: true });
      return;
    }
    focus.current = true;
    update({ anchor, reply, body: draft?.body ?? "" });
  };
  const cancel = (restoreFocus: boolean) => {
    if (!draft || draft.saving) return;
    update();
    if (restoreFocus) pane(draft.anchor)?.focus();
  };
  const change = async (action: string, comment: Partial<Note>) => {
    await api("diff/comment", { workspaceId: ws, entityId: entity, action, comment });
    await qc.invalidateQueries({ queryKey: ["diff-comments", ws, entity] });
  };
  const submit = async () => {
    if (!draft || draft.saving || drafts.getState().get(path) !== draft || !draft.body.trim()) return;
    const { anchor, reply } = draft;
    const body = draft.body.trim();
    const owner = pane(anchor);
    update({ ...draft, saving: true, error: undefined });
    try {
      await change(reply ? "reply" : "add", reply ? { id: reply, body } : { ...anchor, path, body });
      if (owner?.getDomNode()?.querySelector(".diff-note-draft")?.contains(document.activeElement))
        owner.focus();
      update();
    } catch (error) {
      update({ ...draft, error: error instanceof Error ? error.message : String(error) });
    }
  };
  const saved = (note: Note) => {
    const resolved = note.status === "resolved";
    const resolveLabel = resolved ? msg("Reopen") : msg("Resolve");
    const act = (action: string) => {
      void change(action, { id: note.id }).catch((e) => onError(String(e)));
    };
    return (
      <div
        key={note.id}
        className="review-note"
        tabIndex={-1}
        data-note-id={note.id}
        onMouseDown={(e) => e.stopPropagation()}
        onMouseUp={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <div className="diff-note-header">
          <div>
            <b>{lineLabel(note)}</b>{" "}
            {!split && note.side === "original" && msg("Original")}{" "}
            {note.outdated ? msg("Outdated") : note.status === "sent" ? msg("Sent") : ""}
          </div>
          <div className="diff-note-actions">
            <Hint label={resolveLabel}>
              <button type="button" aria-label={resolveLabel} onClick={() => act(resolved ? "reopen" : "resolve")}>
                {resolved ? <RotateCcw /> : <Check />}
              </button>
            </Hint>
            <Hint label={msg("Reply")}>
              <button type="button" aria-label={msg("Reply")} onClick={() => open(note, note.id)}><Reply /></button>
            </Hint>
            <Hint label={msg("Delete")}>
              <button type="button" aria-label={msg("Delete")} onClick={() => act("delete")}><Trash2 /></button>
            </Hint>
          </div>
        </div>
        {!resolved && <div className="diff-note-body"><Markdown>{note.body}</Markdown></div>}
      </div>
    );
  };
  const originalInUnified = !split && (draft?.anchor.side === "original" || notes.some((n) => n.side === "original"));
  const [changes, setChanges] = useState<monaco.editor.ILineChange[]>([]);
  useLayoutEffect(() => {
    if (!editor || !originalInUnified) return;
    const sync = () => setChanges(editor.getLineChanges() ?? []);
    const subscription = editor.onDidUpdateDiff(sync);
    sync();
    return () => subscription.dispose();
  }, [editor, originalInUnified]);
  const projection = (anchor: Anchor) => !split && anchor.side === "original"
    ? originalNotePosition(anchor.end, changes) : undefined;
  const inline = (note: Note) => editor && !note.outdated;
  const detached = notes.filter((note) => !inline(note));
  const detachedDraft = draft?.reply && detached.some((note) => note.id === draft.reply);
  const form = draft && (
    <NoteForm
      draft={draft}
      write={(body) => update({ ...draft, body, error: undefined })}
      cancel={cancel}
      submit={() => void submit()}
    />
  );
  const cards = (
    <>
      {notes.filter(inline).map((note) => (
        <NoteZone key={note.id} editor={pane(note)!} anchor={note} projectedLine={projection(note)}>
          {saved(note)}
        </NoteZone>
      ))}
      {detached.length > 0 && (
        <div className="diff-detached-notes">
          {detached.map(saved)}
          {detachedDraft && form}
        </div>
      )}
      {draft && editor && !detachedDraft && (
        <NoteZone editor={pane(draft.anchor)!} anchor={draft.anchor} projectedLine={projection(draft.anchor)} drafting focus={focus.current}>
          {form}
        </NoteZone>
      )}
    </>
  );
  return { setEditor, open, cards };
}
