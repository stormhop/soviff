import { useEffect, useId, useState, type ReactNode } from "react";
import { ChevronRight, Hourglass, Loader2 } from "lucide-react";
import { cn } from "../../../shared/lib/utils";
import { activeTurnLabel, activeTurnLabelText, formatTurnDuration } from "./lib/agent-cycle";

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

export function ElapsedTime({ startedAt }: { startedAt: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const start = Date.parse(startedAt);
  if (!Number.isFinite(start) || startedAt.startsWith("0001-")) return null;
  return <span aria-live="off" className="shrink-0 text-xs tabular-nums text-chat-foreground-faint">{formatTurnDuration((now - start) / 1000)}</span>;
}

export function NativeChatTurnActivityLine({
  startedAt,
  activityText,
  thinking,
  stopping,
  sendingTo,
  reasoning,
  open = false,
  onOpenChange,
}: {
  startedAt?: string;
  activityText?: string | null;
  thinking: boolean;
  stopping?: boolean;
  sendingTo?: string;
  reasoning?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const label = activeTurnLabelText(activeTurnLabel({ activityText, thinking, stopping, sendingTo }));
  const labelId = useId();
  const expandable = Boolean(reasoning);
  const shown = expandable && open;
  return (
    <div>
      <div
        className="group/reasoning relative flex min-h-6 items-center gap-1.5 text-sm leading-relaxed text-chat-foreground-faint"
        data-native-chat-turn-activity="true"
        data-state={shown ? "open" : "closed"}
      >
        <NativeChatLoadingSpinner className="size-4" />
        <span id={labelId} aria-live="polite" className="min-w-0 truncate text-chat-foreground">
          {label}
        </span>
        {startedAt && <ElapsedTime key={startedAt} startedAt={startedAt} />}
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
        <div className="mt-1 max-h-80 overflow-y-auto pl-5.5 text-sm text-chat-foreground-faint">
          {reasoning}
        </div>
      ) : null}
    </div>
  );
}
