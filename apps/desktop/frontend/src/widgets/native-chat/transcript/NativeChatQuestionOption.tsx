import { Check } from "lucide-react";
import { msg } from "../../../shared/i18n/use-translate";
import { cn } from "../../../shared/lib/utils";

const RECOMMENDED = /\s*\(recommended\)$/i;

export function NativeChatQuestionOption({ badge, label, description, preview, selected, disabled, onSelect, onEnter }: {
  badge: string;
  label: string;
  description?: string;
  preview?: string;
  selected: boolean;
  disabled: boolean;
  onSelect: () => void;
  onEnter: () => void;
}) {
  return (
    <div className={cn("overflow-hidden rounded-lg border border-transparent bg-foreground/5 has-[>button:focus-visible]:border-ring", selected ? "border-foreground/45 bg-accent text-accent-foreground" : "hover:bg-foreground/8")}>
      <button
        type="button"
        disabled={disabled}
        aria-pressed={selected}
        className="grid w-full grid-cols-[auto_1fr] gap-x-2.5 px-3 py-2.5 text-left outline-none disabled:pointer-events-none"
        onClick={onSelect}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          const modified = event.metaKey || event.ctrlKey || event.altKey || event.shiftKey;
          if (!event.repeat && !modified) onEnter();
        }}
      >
        <span className={cn("grid size-5.5 place-items-center rounded-md text-xs font-semibold", selected ? "bg-primary text-primary-foreground" : "border border-question-option-border bg-chat-composer-surface")}>
          {selected ? <Check className="size-3.5" strokeWidth={3} /> : badge}
        </span>
        <span className="min-w-0 self-center text-sm font-medium break-words">
          <span>{label.replace(RECOMMENDED, "")}</span>
          {RECOMMENDED.test(label) && (
            <span data-native-chat-question-recommended className="ml-1.5 rounded-full bg-status-success/16 px-1.5 text-2xs font-semibold whitespace-nowrap text-status-success">
              {msg("Recommended")}
            </span>
          )}
        </span>
        {description && <span className="col-start-2 text-xs whitespace-pre-wrap text-muted-foreground">{description}</span>}
      </button>
      {selected && preview && (
        <pre ref={(node) => node?.scrollIntoView?.({ block: "nearest" })} className="max-h-56 overflow-auto border-t border-border bg-chat-code-surface px-3 py-2 font-mono text-chat-code scrollbar-sleek">
          {preview}
        </pre>
      )}
    </div>
  );
}
