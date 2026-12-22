import { Extension } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";

export const SplitHardBreaks = Extension.create({
  name: "splitHardBreaks",
  addProseMirrorPlugins: () => [
    new Plugin({
      appendTransaction(changes, _before, { doc, tr }) {
        if (!changes.some((change) => change.docChanged)) return null;
        doc.descendants((node, position) => {
          if (node.type.name !== "hardBreak") return;
          const at = tr.mapping.map(position);
          tr.delete(at, at + node.nodeSize).split(at);
        });
        return tr.docChanged ? tr : null;
      },
    }),
  ],
});
