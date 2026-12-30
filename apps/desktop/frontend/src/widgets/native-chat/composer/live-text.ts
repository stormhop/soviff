import type { Editor } from "@tiptap/react";
import type { Transaction } from "@tiptap/pm/state";

export type LiveText = {
  update: (text: string) => void;
  finish: (text: string) => void;
  discard: () => void;
};

export function startLiveText(editor: Editor, onInterrupted: () => void): LiveText {
  const { from: start, to: end } = editor.state.selection;
  const original = editor.state.doc.slice(start, end);
  const before = editor.state.doc.textBetween(0, start, "\n", "\ufffc");
  const after = editor.state.doc.textBetween(end, editor.state.doc.content.size, "\n", "\ufffc");
  const leading = before && !/\s$/.test(before) ? " " : "";
  const trailing = /^[\p{L}\p{N}\ufffc]/u.test(after) ? " " : "";
  const closed = /^\s*[.,!?;:…]/.test(after);
  let range = { from: start, to: end };
  let own = false;
  let active = true;

  const follow = ({ transaction }: { transaction: Transaction }) => {
    if (own || !transaction.docChanged) return;
    let touched = false;
    transaction.mapping.maps.forEach((map, index) => {
      const rest = transaction.mapping.slice(0, index);
      const from = rest.map(range.from, -1);
      const to = rest.map(range.to, 1);
      map.forEach((oldStart, oldEnd) => { touched ||= oldStart < to && oldEnd > from; });
    });
    range = { from: transaction.mapping.map(range.from, 1), to: transaction.mapping.map(range.to, -1) };
    if (!touched) return;
    close();
    onInterrupted();
  };
  const close = () => {
    active = false;
    editor.off("transaction", follow);
  };
  const apply = (change: (transaction: Transaction) => Transaction) => {
    own = true;
    try {
      editor.view.dispatch(change(editor.state.tr));
    } finally {
      own = false;
    }
  };
  const write = (text: string, history: boolean) => apply((transaction) => {
    const content = text && leading + (closed ? text.replace(/[.,!?;:…]+$/, "") : text) + trailing;
    transaction.insertText(content, range.from, range.to).setMeta("addToHistory", history);
    range = { from: range.from, to: range.from + content.length };
    return transaction;
  });
  const restore = () => apply((transaction) => {
    transaction.replace(range.from, range.to, original).setMeta("addToHistory", false);
    range = { from: range.from, to: range.from + original.size };
    return transaction;
  });
  editor.on("transaction", follow);
  return {
    update(text) {
      if (active && !editor.isDestroyed && text) write(text, false);
    },
    finish(text) {
      if (!active || editor.isDestroyed) return;
      restore();
      if (text) write(text, true);
      close();
      editor.commands.focus();
    },
    discard() {
      if (!active || editor.isDestroyed) return;
      restore();
      close();
    },
  };
}
