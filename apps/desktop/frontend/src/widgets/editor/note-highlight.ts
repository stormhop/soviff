import { Extension } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

export type NoteRange = { from: number; to: number };
type Layer = "notes" | "draft";
type Update = Partial<Record<Layer, NoteRange[]>>;

const key = new PluginKey<Record<Layer, DecorationSet>>("noteHighlight");

function marks(doc: Node, ranges: NoteRange[], className: string) {
  return DecorationSet.create(
    doc,
    ranges.filter(({ from, to }) => from < to).map(({ from, to }) => Decoration.inline(from, to, { class: className })),
  );
}

export function highlightNotes(state: EditorState, update: Update) {
  return state.tr.setMeta(key, update);
}

export const NoteHighlight = Extension.create({
  name: "noteHighlight",
  addProseMirrorPlugins: () => [
    new Plugin({
      key,
      state: {
        init: () => ({ notes: DecorationSet.empty, draft: DecorationSet.empty }),
        apply(tr, layers) {
          const update: Update = tr.getMeta(key) ?? {};
          return {
            notes: update.notes ? marks(tr.doc, update.notes, "rich-note") : layers.notes.map(tr.mapping, tr.doc),
            draft: update.draft ? marks(tr.doc, update.draft, "rich-note rich-note-draft") : layers.draft.map(tr.mapping, tr.doc),
          };
        },
      },
      props: {
        decorations(state) {
          const layers = key.getState(state);
          return layers?.notes.add(state.doc, layers.draft.find());
        },
      },
    }),
  ],
});
