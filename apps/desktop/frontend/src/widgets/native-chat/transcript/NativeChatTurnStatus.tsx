import { useEffect, useState } from "react";
import { ChevronRight } from "lucide-react";
import { msg } from "../../../shared/i18n/use-translate";
import { cn } from "../../../shared/lib/utils";
import { turnStatusLabel, type TurnVerdict } from "./lib/agent-cycle";

function useElapsedSeconds(startedAt: string | undefined, counting: boolean) {
  const [mountedAt] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!counting) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [counting]);
  if (!counting) return 0;
  const start = startedAt ? Date.parse(startedAt) : NaN;
  return Math.max(0, Math.floor((now - (Number.isFinite(start) ? start : mountedAt)) / 1000));
}

export function NativeChatTurnStatus({
  startedAt,
  workedSeconds,
  verdict,
  expanded = false,
  onToggleExpanded,
}: {
  startedAt?: string;
  workedSeconds: number | null;
  verdict?: TurnVerdict;
  expanded?: boolean;
  onToggleExpanded?: () => void;
}) {
  const active = workedSeconds == null;
  const elapsed = useElapsedSeconds(startedAt, active);
  const label = turnStatusLabel(workedSeconds, elapsed, verdict);
  const className =
    "flex min-h-8 items-center gap-1 border-b border-border/60 text-sm text-chat-foreground-faint tabular-nums";
  if (!active && onToggleExpanded) {
    return (
      <button
        type="button"
        data-native-chat-turn-status="settled"
        className={cn(
          className,
          "w-full text-left hover:text-chat-foreground-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        )}
        aria-label={`${label}, ${msg("Toggle turn details")}`}
        aria-expanded={expanded}
        onClick={onToggleExpanded}
      >
        <span>{label}</span>
        <ChevronRight
          aria-hidden="true"
          className={cn("size-3.5 transition-transform motion-reduce:transition-none", expanded && "rotate-90")}
        />
      </button>
    );
  }
  return (
    <div
      className={className}
      data-native-chat-turn-status={active ? "active" : "settled"}
      aria-label={active ? msg("Agent is responding") : undefined}
    >
      <span>{label}</span>
    </div>
  );
}
