import { ChevronRight } from "lucide-react";
import { msg } from "../../../shared/i18n/use-translate";
import { cn } from "../../../shared/lib/utils";
import { turnStatusLabel, type TurnVerdict } from "./lib/agent-cycle";

export function NativeChatTurnStatus({
  workedSeconds,
  verdict,
  expanded = false,
  onToggleExpanded,
}: {
  workedSeconds: number | null;
  verdict?: TurnVerdict;
  expanded?: boolean;
  onToggleExpanded?: () => void;
}) {
  const label = turnStatusLabel(workedSeconds, verdict);
  const head = <span className="min-w-0 truncate">{label}</span>;
  const className =
    "flex min-h-5 w-full items-center gap-1 text-caption text-chat-foreground-faint tabular-nums";
  if (onToggleExpanded) {
    return (
      <button
        type="button"
        data-native-chat-turn-status="settled"
        className={cn(
          className,
          "rounded-sm text-left hover:text-chat-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        )}
        aria-label={`${label}, ${msg("Toggle turn details")}`}
        aria-expanded={expanded}
        onClick={onToggleExpanded}
      >
        {head}
        <ChevronRight
          aria-hidden="true"
          className={cn("size-3 shrink-0 transition-transform motion-reduce:transition-none", expanded && "rotate-90")}
        />
      </button>
    );
  }
  return (
    <div className={className} data-native-chat-turn-status="settled">
      {head}
    </div>
  );
}
