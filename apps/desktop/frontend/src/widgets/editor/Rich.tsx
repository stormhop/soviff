import { useEffect, useRef, useState } from "react";
import { useEditor, EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Markdown } from "@tiptap/markdown";
import { TableKit } from "@tiptap/extension-table";
import { TaskList, TaskItem } from "@tiptap/extension-list";
import Image from "@tiptap/extension-image";
import {
  Details,
  DetailsSummary,
  DetailsContent,
} from "@tiptap/extension-details";
import Mathematics from "@tiptap/extension-mathematics";
import CodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import { common, createLowlight } from "lowlight";
import type { FileDocument } from "./document";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { RichMarkdownTableControls } from "./tables/RichMarkdownTableControls";
import { RichMarkdownToolbar } from "./RichMarkdownToolbar";
import { RichNotes } from "./RichNotes";
import "./rich.css";
import { createRichMarkdownAnnotationHighlightExtension } from "./rich-markdown-annotation-highlight";

const extensions = [
  createRichMarkdownAnnotationHighlightExtension(),
  StarterKit.configure({ codeBlock: false, link: { openOnClick: false } }),
  Markdown,
  TableKit,
  TaskList,
  TaskItem.configure({ nested: true }),
  Image,
  Details,
  DetailsSummary,
  DetailsContent,
  Mathematics,
  CodeBlockLowlight.configure({ lowlight: createLowlight(common) }),
];
export function richMarkdownSource(
  loaded: { value: string; markdown: string } | null,
  markdown: string,
) {
  return loaded && markdown === loaded.markdown ? loaded.value : markdown;
}
export function isRichEditIntent(event: Event) {
  if (["beforeinput", "input", "textInput", "paste", "drop", "cut"].includes(event.type)) return true;
  if (event.type === "click" || event.type === "pointerdown")
    return event.target instanceof Element && !!event.target.closest("button,[role=menuitem]");
  if (event.type === "keydown") {
    const key = event as unknown as Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey">;
    if (!key.metaKey && !key.ctrlKey && key.key.length === 1) return true;
    if (["Enter", "Backspace", "Delete", "Tab"].includes(key.key)) return true;
    return !!(key.metaKey || key.ctrlKey) && key.key.length === 1 && !"acfp".includes(key.key.toLowerCase());
  }
  return false;
}
export default function Rich({ doc }: { doc: FileDocument }) {
  const scroll = useRef<HTMLDivElement>(null);
  const spell = useSettingsStore((s) => s.settings.editorSpellcheck);
  const loaded = useRef<{ value: string; markdown: string } | null>(null);
  const intent = useRef(false);
  const ed = useEditor(
    {
      extensions,
      editorProps: {
        attributes: { class: "rich-markdown-editor" },
        handleDOMEvents: {
          beforeinput: () => {
            intent.current = true;
            return false;
          },
        },
      },
      content: doc.model.getValue(),
      contentType: "markdown",
      onCreate: ({ editor }) => {
        loaded.current = {
          value: doc.model.getValue(),
          markdown: editor.getMarkdown(),
        };
      },
      onUpdate: ({ editor }) => {
        const markdown = editor.getMarkdown();
        if (!intent.current) {
          if (loaded.current) loaded.current = { ...loaded.current, markdown };
          return;
        }
        const next = richMarkdownSource(loaded.current, markdown);
        if (next !== doc.model.getValue())
          doc.model.pushEditOperations(
            [],
            [{ range: doc.model.getFullModelRange(), text: next }],
            () => null,
          );
      },
    },
    [doc],
  );
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    if (!ed) return;
    const ready = () => setMounted(true);
    if (ed.isInitialized) ready();
    ed.on("create", ready);
    return () => {
      ed.off("create", ready);
      setMounted(false);
    };
  }, [ed]);
  useEffect(() => {
    if (!ed) return;
    const sync = () => {
      const value = doc.model.getValue();
      if (loaded.current?.value === value) return;
      if (ed.getMarkdown() !== value)
        ed.commands.setContent(value, {
          contentType: "markdown",
          emitUpdate: false,
        });
      loaded.current = { value, markdown: ed.getMarkdown() };
    };
    const sub = doc.model.onDidChangeContent(sync);
    return () => sub.dispose();
  }, [doc, ed]);
  return (
    <div
      className="rich-markdown-editor-shell"
      spellCheck={spell}
      onInputCapture={(e) => (intent.current ||= isRichEditIntent(e.nativeEvent))}
      onBeforeInputCapture={(e) => (intent.current ||= isRichEditIntent(e.nativeEvent))}
      onPasteCapture={(e) => (intent.current ||= isRichEditIntent(e.nativeEvent))}
      onDropCapture={(e) => (intent.current ||= isRichEditIntent(e.nativeEvent))}
      onCutCapture={(e) => (intent.current ||= isRichEditIntent(e.nativeEvent))}
      onClickCapture={(e) => (intent.current ||= isRichEditIntent(e.nativeEvent))}
      onPointerDownCapture={(e) => (intent.current ||= isRichEditIntent(e.nativeEvent))}
      onKeyDownCapture={(e) => (intent.current ||= isRichEditIntent(e.nativeEvent))}
    >
      <RichMarkdownToolbar editor={ed} />
      <div className="relative min-h-0 flex-1 overflow-auto select-text" ref={scroll}>
        <EditorContent editor={ed} />
        {mounted && <RichMarkdownTableControls editor={ed} scrollContainerRef={scroll} />}
      </div>
      {ed && mounted && <RichNotes editor={ed} doc={doc} />}
    </div>
  );
}
