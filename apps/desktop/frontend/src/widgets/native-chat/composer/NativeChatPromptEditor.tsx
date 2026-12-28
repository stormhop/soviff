import { useLanguage } from "../../../shared/i18n/language";
import { msg } from "../../../shared/i18n/use-translate";
import { useLayoutEffect, useRef, type RefObject } from "react";
import { EditorContent, Node, ReactNodeViewRenderer, useEditor, type JSONContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { promptTokens } from "./model/file-references";
import { NativeChatFileReferencePill } from "./NativeChatFileReferencePill";
import { NativeChatImageReferencePill } from "./NativeChatImageReferencePill";
import { NativeChatSkillPill } from "./NativeChatSkillPill";

import { SplitHardBreaks } from "./split-hard-breaks";

const extensions = [
  SplitHardBreaks,
  StarterKit.configure({
    paragraph: { HTMLAttributes: { dir: "auto" } },
    blockquote: false, bold: false, bulletList: false, code: false, codeBlock: false,
    dropcursor: false, gapcursor: false, heading: false, horizontalRule: false,
    italic: false, link: false, listItem: false, orderedList: false, strike: false,
    underline: false, trailingNode: false,
  }),
  Node.create({
    name: "fileReference", group: "inline", inline: true, atom: true, selectable: true,
    addAttributes: () => ({ token: { default: "" }, path: { default: "" } }),
    renderHTML: ({ node }) => ["span", { "data-native-chat-file-reference": node.attrs.path }],
    renderText: ({ node }) => node.attrs.token,
    addNodeView: () => ReactNodeViewRenderer(NativeChatFileReferencePill),
  }),
  Node.create({
    name: "imageReference", group: "inline", inline: true, atom: true, selectable: true,
    addAttributes: () => ({ token: { default: "" } }),
    renderHTML: ({ node }) => ["span", { "data-native-chat-image-reference": node.attrs.token }],
    renderText: ({ node }) => node.attrs.token,
    addNodeView: () => ReactNodeViewRenderer(NativeChatImageReferencePill),
  }),
  Node.create({
    name: "skill", group: "inline", inline: true, atom: true,
    addAttributes: () => ({ token: { default: "" } }),
    renderHTML: ({ node }) => ["span", { "data-skill": node.attrs.token }, node.attrs.token],
    renderText: ({ node }) => node.attrs.token,
    addNodeView: () => ReactNodeViewRenderer(NativeChatSkillPill),
  }),
];

function documentFor(
  value: string,
  skills: readonly string[],
  files: ReadonlyMap<string, string>,
  images: ReadonlySet<string>,
): JSONContent {
  return { type: "doc", content: value.split("\n").map(line => ({
    type: "paragraph",
    content: promptTokens(line).map(text =>
      files.has(text) ? { type: "fileReference", attrs: {token:text, path:files.get(text)} } :
      images.has(text) ? { type: "imageReference", attrs: { token: text } } :
      skills.includes(text) ? { type: "skill", attrs: { token: text } } : { type: "text", text }),
  })) };
}

export function NativeChatPromptEditor({ value, placeholder, onChange, disabled, inputRef, insertTextRef, skills, files, images, promptSuggestion, onAcceptSuggestion }: {
  placeholder?: string;
  value: string; onChange: (value: string) => void; disabled: boolean;
  inputRef: RefObject<HTMLElement | null>; skills: readonly string[]; files: ReadonlyMap<string,string>;
  images: ReadonlySet<string>;
  insertTextRef?: RefObject<((text: string) => boolean) | null>;
  promptSuggestion?: string;
  onAcceptSuggestion?: () => void;
}) {
  useLanguage();
  const defaultPlaceholder = placeholder ?? msg("Ask anything, @ to mention files, / for commands");
  const activeSuggestion = !disabled && !value && promptSuggestion ? promptSuggestion : "";
  const change = useRef(onChange);
  useLayoutEffect(() => { change.current = onChange; }, [onChange]);
  const editor = useEditor({
    extensions,
    content: documentFor(value, skills, files, images),
    editable: !disabled,
    enableInputRules: false,
    enablePasteRules: false,
    editorProps: { attributes: {
      "data-native-chat-prompt-editor": "true", role: "textbox", "aria-multiline": "true",
      "aria-label": defaultPlaceholder, autocorrect: "off", autocapitalize: "off", spellcheck: "false",
      class: "w-full bg-transparent px-2 py-1 outline-none min-h-12 max-h-[calc(8lh+0.5rem)] overflow-y-auto whitespace-pre-wrap break-words text-chat-foreground-strong [&_p]:m-0 select-text",
    } },
    onUpdate: ({ editor }) => change.current(editor.getText({ blockSeparator: "\n" })),
  });
  useLayoutEffect(() => {
    if (!editor || editor.isDestroyed) return;
    inputRef.current = editor.view.dom;
    return () => { inputRef.current = null; };
  }, [editor, inputRef]);
  useLayoutEffect(() => {
    if (!insertTextRef) return;
    insertTextRef.current = text => {
      if (!editor || disabled || !text.trim()) return false;
      const { from, to } = editor.state.selection;
      const before = editor.state.doc.textBetween(0, from, "\n");
      const after = editor.state.doc.textBetween(to, editor.state.doc.content.size, "\n");
      const leading = before && !/\s$/.test(before) ? " " : "";
      const trailing = after && !/^\s/.test(after) ? " " : "";
      return editor.chain().focus().insertContent(leading + text.trim() + trailing).run();
    };
    return () => { insertTextRef.current = null; };
  }, [editor, disabled, insertTextRef]);
  const refocus = useRef(false);
  useLayoutEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const { dom } = editor.view;
    if (disabled) {
      if (editor.isEditable) refocus.current = document.activeElement === dom;
      editor.setEditable(false, false);
      return;
    }
    editor.setEditable(true, false);
    if (!refocus.current) return;
    refocus.current = false;
    const focused = document.activeElement;
    const anchor = document.getSelection()?.anchorNode;
    if (focused === dom || (focused === document.body && (!anchor || dom.contains(anchor)))) editor.view.focus();
  }, [editor, disabled]);
  useLayoutEffect(() => {
    if (!editor || editor.isDestroyed || editor.view.composing) return;
    if (editor.getText({ blockSeparator: "\n" }) === value) {
      const expected = documentFor(value, skills, files, images);
      if (editor.state.doc.eq(editor.schema.nodeFromJSON(expected))) return;
      if (!skills.some(token => value.includes(token)) && files.size === 0 && images.size === 0) return;
    }
    editor.commands.setContent(documentFor(value, skills, files, images), { emitUpdate: false });
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
  }, [editor, value, skills, files, images]);
  return <div className="native-chat-prompt relative">
    {!value && (
      <div
        dir="auto"
        className="native-chat-prompt-hint pointer-events-none absolute inset-x-2 top-1 overflow-hidden whitespace-break-spaces break-words text-chat-foreground-faint"
      >
        <span aria-hidden={activeSuggestion ? undefined : true}>
          {activeSuggestion || placeholder || (
            <>
              <span className="native-chat-hint-long">{defaultPlaceholder}</span>
              <span className="native-chat-hint-short">{msg("Message")}</span>
            </>
          )}
        </span>
        {activeSuggestion && onAcceptSuggestion && (
          <button
            type="button"
            tabIndex={-1}
            aria-label={msg("Accept suggestion")}
            className="pointer-events-auto ms-1.5 inline-flex cursor-pointer align-middle opacity-80 hover:opacity-100"
            onMouseDown={(e) => e.preventDefault()}
            onClick={onAcceptSuggestion}
          >
            <kbd className="inline-flex h-4 items-center rounded border border-border/80 bg-muted/70 px-1 font-mono text-3xs font-medium leading-none text-muted-foreground">
              Tab
            </kbd>
          </button>
        )}
      </div>
    )}
    <EditorContent editor={editor}/>
  </div>;
}
