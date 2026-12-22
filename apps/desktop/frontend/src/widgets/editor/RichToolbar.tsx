import type { ReactNode } from "react";
import { useEditorState, type ChainedCommands, type Editor } from "@tiptap/react";
import {
  Bold, ChevronRight, Heading1, Heading2, Heading3, Heading4, Heading5, Italic, List, ListOrdered,
  ListTodo, Pilcrow, Quote, Strikethrough, Table, type LucideIcon,
} from "lucide-react";
import { msg } from "../../shared/i18n/use-translate";
import { Hint } from "../../shared/ui/Hint";

type Tool = {
  label: string;
  icon: LucideIcon;
  run: (chain: ChainedCommands) => ChainedCommands;
  active?: (editor: Editor) => boolean;
};

const heading = (level: 1 | 2 | 3 | 4 | 5, icon: LucideIcon): Tool => ({
  label: `Heading ${level}`,
  icon,
  run: (chain) => chain.toggleHeading({ level }),
  active: (editor) => editor.isActive("heading", { level }),
});

const groups: Tool[][] = [
  [
    { label: "Body text", icon: Pilcrow, run: (chain) => chain.setParagraph() },
    heading(1, Heading1),
    heading(2, Heading2),
    heading(3, Heading3),
    heading(4, Heading4),
    heading(5, Heading5),
  ],
  [
    { label: "Bold", icon: Bold, run: (chain) => chain.toggleBold(), active: (editor) => editor.isActive("bold") },
    { label: "Italic", icon: Italic, run: (chain) => chain.toggleItalic(), active: (editor) => editor.isActive("italic") },
    { label: "Strike", icon: Strikethrough, run: (chain) => chain.toggleStrike(), active: (editor) => editor.isActive("strike") },
  ],
  [
    { label: "Bullet list", icon: List, run: (chain) => chain.toggleBulletList(), active: (editor) => editor.isActive("bulletList") },
    { label: "Numbered list", icon: ListOrdered, run: (chain) => chain.toggleOrderedList(), active: (editor) => editor.isActive("orderedList") },
    { label: "Checklist", icon: ListTodo, run: (chain) => chain.toggleTaskList(), active: (editor) => editor.isActive("taskList") },
  ],
  [
    { label: "Quote", icon: Quote, run: (chain) => chain.toggleBlockquote(), active: (editor) => editor.isActive("blockquote") },
    { label: "Collapsible section", icon: ChevronRight, run: (chain) => chain.setDetails() },
    { label: "Insert table", icon: Table, run: (chain) => chain.insertTable({ rows: 3, cols: 3, withHeaderRow: true }) },
  ],
];

export function ToolButton({ label, disabled, pressed, onClick, children }: {
  label: string;
  disabled?: boolean;
  pressed?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Hint label={msg(label)}>
      <button
        type="button"
        className="rich-tool"
        aria-label={msg(label)}
        aria-pressed={pressed}
        disabled={disabled}
        onMouseDown={(event) => event.preventDefault()}
        onClick={onClick}
      >
        {children}
      </button>
    </Hint>
  );
}

export function RichToolbar({ editor }: { editor: Editor }) {
  const active = useEditorState({
    editor,
    selector: ({ editor }) => groups.flat().filter((tool) => tool.active?.(editor)).map((tool) => tool.label),
  });
  return (
    <div className="rich-toolbar" role="toolbar" aria-label={msg("Format")}>
      {groups.map((tools) => (
        <div key={tools[0].label} className="rich-tool-group">
          {tools.map(({ label, icon: Icon, run, active: toggles }) => (
            <ToolButton
              key={label}
              label={label}
              pressed={toggles && active.includes(label)}
              onClick={() => run(editor.chain().focus()).run()}
            >
              <Icon size={14} />
            </ToolButton>
          ))}
        </div>
      ))}
    </div>
  );
}
