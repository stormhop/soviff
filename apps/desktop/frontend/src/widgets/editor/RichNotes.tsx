import { msg } from "../../shared/i18n/use-translate";
import { useEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { MessageSquarePlus, X } from "lucide-react";
import { Lexer } from "marked";
import { api } from "../../shared/api/client";
import { Button } from "../../shared/ui/button";
import type { Note } from "../diff/review";
import type { FileDocument } from "./document";
import { richMarkdownAnnotationHighlightPluginKey } from "./rich-markdown-annotation-highlight";
import { getRichMarkdownCommentBlocks } from "./rich-markdown-comment-blocks";

export function sourceRanges(source: string, splitLists: boolean) {
  let offset = 0;
  const ranges: { start: number; end: number }[] = [];
  for (const token of Lexer.lex(source)) {
    const lineCount = token.raw.split("\n").length - 1;
    if (splitLists && token.type === "list") {
      let itemOffset = offset;
      for (const item of token.items) {
        ranges.push({ start: itemOffset + 1, end: itemOffset + item.raw.trimEnd().split("\n").length });
        itemOffset += item.raw.split("\n").length - 1;
      }
    } else if (token.type !== "space")
      ranges.push({ start: offset + 1, end: offset + token.raw.trimEnd().split("\n").length });
    offset += lineCount;
  }
  return ranges;
}

function sourceBlocks(editor: Editor, doc: FileDocument) {
  const blocks = getRichMarkdownCommentBlocks(editor);
  const source = doc.model.getValue().replace(/\r\n/g, "\n");
  if (source.trimEnd() === editor.getMarkdown().trimEnd()) return blocks;
  for (const splitLists of [true, false]) {
    const ranges = sourceRanges(source, splitLists);
    if (ranges.length === blocks.length)
      return blocks.map((block, i) => ({ ...block, startLine: ranges[i].start, endLine: ranges[i].end }));
  }
  return [];
}

function selectionAnchor(editor: Editor, doc: FileDocument) {
  const { from, to } = editor.state.selection;
  const selected = sourceBlocks(editor, doc).filter(b => b.from <= to && b.to >= from);
  if (!selected.length) return;
  const start = selected[0].startLine, end = selected[selected.length - 1].endLine;
  const text = doc.model.getLinesContent().slice(start - 1, end).join("\n");
  return { path: doc.path, side: "modified", start, end, text };
}

export function RichNotes({ editor, doc }: { editor: Editor; doc: FileDocument }) {
  const client = useQueryClient();
  const entityId = "diff:working";
  const queryKey = ["diff-comments", doc.workspaceId, entityId];
  const request = { workspaceId: doc.workspaceId, entityId };
  const notes = useQuery({ queryKey, queryFn: () => api<Note[]>("diff/comments", request) });
  const [selected, select] = useState(false);
  const [anchor, setAnchor] = useState<ReturnType<typeof selectionAnchor>>();
  const [body, write] = useState("");
  const [error, fail] = useState("");
  const [pending, setPending] = useState(false);
  const saving = useRef(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const [expanded, expand] = useState(false);
  const fileNotes = notes.data?.filter(n => n.path === doc.path && n.status !== "resolved") ?? [];
  useEffect(() => {
    const saved = (notes.data ?? []).filter(n => n.path === doc.path && n.status !== "resolved");
    const blocks = saved.length ? sourceBlocks(editor, doc) : [];
    const lines = saved.length ? doc.model.getLinesContent() : [];
    const ranges = saved.flatMap(note => {
      if (lines.slice(note.start - 1, note.end).join("\n") !== note.text) return [];
      return blocks.filter(block => block.startLine <= note.end && block.endLine >= note.start);
    });
    editor.view.dispatch(editor.state.tr.setMeta(richMarkdownAnnotationHighlightPluginKey, { noteRanges: ranges }));
  }, [editor, doc, doc.revision, notes.data]);
  function open() {
    const next = selectionAnchor(editor, doc);
    if (!next) {
      fail(msg("This selection could not be matched to the Markdown source."));
      return;
    }
    const { from, to } = editor.state.selection;
    editor.view.dispatch(editor.state.tr.setMeta(richMarkdownAnnotationHighlightPluginKey, { activeRange: { from, to } }));
    setAnchor(next);
    write("");
    fail("");
  }
  useEffect(() => {
    const update = () => select(!editor.state.selection.empty);
    const key = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "a") {
        event.preventDefault();
        event.stopPropagation();
        open();
      }
    };
    const element = editor.view.dom;
    editor.on("selectionUpdate", update);
    element.addEventListener("keydown", key, true);
    return () => {
      editor.off("selectionUpdate", update);
      element.removeEventListener("keydown", key, true);
    };
  }, [editor, doc]);
  useEffect(() => { if (anchor) field.current?.focus(); }, [anchor]);
  useEffect(() => {
    if (!anchor) editor.view.dispatch(editor.state.tr.setMeta(richMarkdownAnnotationHighlightPluginKey, { activeRange: null }));
  }, [editor, anchor]);
  async function save() {
    if (!anchor || !body.trim() || saving.current) return;
    saving.current = true;
    setPending(true);
    try {
      await api("diff/comment", { ...request, action: "add", comment: { ...anchor, body: body.trim() } });
      await client.invalidateQueries({ queryKey });
      setAnchor(undefined);
      expand(true);
      fail("");
    } catch (e) { fail(String(e)); }
    finally { saving.current = false; setPending(false); }
  }
  return <div className="absolute right-2 top-12 z-10 flex max-w-[min(280px,90%)] flex-col items-end gap-1">
    {selected && !anchor && <Button variant="outline" size="icon-xs" aria-label={msg("Add review note")} onMouseDown={e => e.preventDefault()} onClick={open}><MessageSquarePlus className="size-3.5" /></Button>}
    {!!fileNotes.length && <Button variant="outline" size="xs" aria-expanded={expanded} onClick={() => expand(!expanded)}>{msg("Review notes (")}{fileNotes.length})</Button>}
    {anchor && <form className="w-full rounded-lg border border-border bg-popover p-2 shadow-floating" onSubmit={e => { e.preventDefault(); void save(); }}>
      <div className="flex items-center justify-between text-xs">{msg("Lines ")}{anchor.start}–{anchor.end}<Button type="button" size="icon-xs" variant="ghost" aria-label={msg("Cancel review note")} onClick={() => setAnchor(undefined)}><X /></Button></div>
      <textarea className="w-full resize-y p-1 text-sm" aria-label={msg("Review note")} ref={field} value={body} onChange={e => write(e.target.value)} onKeyDown={e => {
        if (e.key === "Escape") setAnchor(undefined);
        if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void save(); }
      }} />
      <Button size="xs" type="submit" disabled={!body.trim() || pending}>{msg("Save note")}</Button>
    </form>}
    {expanded && <div className="max-h-64 overflow-auto">{fileNotes.map(note => <div key={note.id} className="rounded-lg border border-border bg-card p-2 text-xs">
      <strong>{msg("Lines ")}{note.start}–{note.end}</strong><p className="whitespace-pre-wrap">{note.body}</p>
    </div>)}</div>}
    {(error || notes.error) && <div role="alert" className="bg-popover p-2 text-xs">{error || String(notes.error)}</div>}
  </div>;
}
