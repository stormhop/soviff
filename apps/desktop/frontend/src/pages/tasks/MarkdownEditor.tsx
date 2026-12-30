import { useRef, useState, type ReactNode } from "react";
import { Bold, Code, Eye, Italic, Link2, PenLine, TextQuote } from "lucide-react";
import { msg } from "../../shared/i18n/english";
import { Textarea } from "../../shared/ui/input";
import { TaskIconButton, TaskMarkdown } from "./TaskMarkdown";
import "./markdown-editor.css";

export function MarkdownEditor({
  value,
  onChange,
  label,
  placeholder,
  url,
  rows = 3,
  disabled,
  invalid,
  autoFocus,
  onSubmit,
  onCancel,
  tools,
  children,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder?: string;
  url?: string;
  rows?: number;
  disabled?: boolean;
  invalid?: boolean;
  autoFocus?: boolean;
  onSubmit?: () => void;
  onCancel?: () => void;
  tools?: (edit: (value: string) => void) => ReactNode;
  children?: ReactNode;
}) {
  const [previewing, show] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const preview = previewing && !!value.trim();
  const change = (next: string) => {
    show(false);
    onChange(next);
  };
  const format = (open: string, close = open) => {
    const node = input.current;
    if (!node || disabled) return;
    const { selectionStart: from, selectionEnd: to } = node;
    const selected = value.slice(from, to);
    const inside = open === "> " ? selected.replaceAll("\n", "\n> ") : selected;
    change(value.slice(0, from) + open + inside + close + value.slice(to));
    requestAnimationFrame(() => {
      if (!node.isConnected) return;
      node.focus();
      node.setSelectionRange(from + open.length, from + open.length + inside.length);
    });
  };
  return (
    <div className="gl-editor" data-invalid={invalid || undefined}>
      {preview ? (
        <div className="gl-preview">
          <TaskMarkdown url={url} content={value} compactLinks />
        </div>
      ) : (
        <Textarea
          ref={input}
          autoFocus={autoFocus}
          disabled={disabled}
          aria-label={label}
          aria-invalid={invalid}
          placeholder={placeholder}
          rows={rows}
          value={value}
          onChange={(event) => change(event.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
              const key = e.key.toLowerCase();
              if (!(key === "enter" && onSubmit) && key !== "b" && key !== "i") return;
              e.preventDefault();
              if (key === "enter") onSubmit?.();
              else format(key === "b" ? "**" : "_");
            } else if (e.key === "Escape" && onCancel) {
              e.stopPropagation();
              onCancel();
            }
          }}
        />
      )}
      <div className="gl-editor-actions">
        {!preview && (
          <div className="flex" role="group" aria-label={msg("Format comment")}>
            <TaskIconButton disabled={disabled} label={msg("Bold")} onClick={() => format("**")}>
              <Bold />
            </TaskIconButton>
            <TaskIconButton disabled={disabled} label={msg("Italic")} onClick={() => format("_")}>
              <Italic />
            </TaskIconButton>
            <TaskIconButton disabled={disabled} label={msg("Inline code")} onClick={() => format("`")}>
              <Code />
            </TaskIconButton>
            <TaskIconButton disabled={disabled} label={msg("Quote")} onClick={() => format("> ", "")}>
              <TextQuote />
            </TaskIconButton>
            <TaskIconButton disabled={disabled} label={msg("Insert link")} onClick={() => format("[", "](https://)")}>
              <Link2 />
            </TaskIconButton>
          </div>
        )}
        <TaskIconButton
          label={preview ? msg("Write") : msg("Preview")}
          pressed={preview}
          disabled={!value.trim()}
          onClick={() => show(!preview)}
        >
          {preview ? <PenLine /> : <Eye />}
        </TaskIconButton>
        {tools?.((next) => {
          change(next);
          requestAnimationFrame(() => input.current?.focus());
        })}
        <span className="flex-1" />
        {children}
      </div>
    </div>
  );
}
