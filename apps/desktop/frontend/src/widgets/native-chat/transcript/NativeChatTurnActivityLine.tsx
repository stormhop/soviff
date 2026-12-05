import { useId, type ReactNode } from "react";
import { ChevronRight, Hourglass, Loader2 } from "lucide-react";
import { cn } from "../../../shared/lib/utils";
import { activeTurnLabel, activeTurnLabelText } from "./lib/agent-cycle";

export function NativeChatLoadingSpinner({ className }: { className?: string }) {
  return (
    <>
      <span aria-hidden="true" className={cn("loading-spinner inline-flex shrink-0 motion-reduce:hidden", className)}>
        <Loader2 className="block size-full" />
      </span>
      <Hourglass aria-hidden="true" className={cn("motion-safe:hidden", className)} />
    </>
  );
}

export function NativeChatTurnActivityLine({
  activityText,
  thinking,
  stopping,
  reasoning,
  open = false,
  onOpenChange,
}: {
  activityText?: string | null;
  thinking: boolean;
  stopping?: boolean;
  reasoning?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const label = activeTurnLabelText(activeTurnLabel({ activityText, thinking, stopping }));
  const labelId = useId();
  const expandable = Boolean(reasoning);
  const shown = expandable && open;
  return (
    <div>
      <div
        className="group/reasoning relative flex min-h-6 items-center gap-1.5 text-sm leading-relaxed text-chat-foreground-faint"
        data-native-chat-turn-activity="true"
        data-state={shown ? "open" : "closed"}
        aria-live="polite"
        aria-atomic="true"
      >
        <NativeChatLoadingSpinner className="size-4" />
        <span id={labelId} className="min-w-0 truncate text-chat-foreground">
          {label}
        </span>
        {expandable ? (
          <>
            <ChevronRight
              aria-hidden="true"
              className={cn(
                "size-3.5 shrink-0 transition-all motion-reduce:transition-none",
                shown ? "rotate-90" : "opacity-0 group-hover/reasoning:opacity-100",
              )}
            />
            <button
              type="button"
              aria-labelledby={labelId}
              aria-expanded={shown}
              className="absolute inset-0 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              onClick={() => onOpenChange?.(!open)}
            />
          </>
        ) : null}
      </div>
      {shown ? (
        <div className="mt-1 max-h-80 overflow-y-auto border-l border-chat-code-border pl-3.5 text-xs text-chat-foreground-faint">
          {reasoning}
        </div>
      ) : null}
    </div>
  );
}
