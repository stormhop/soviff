import { getPinnedQuotaWindow, pinQuotaWindow, useQuotaWindowPins } from "./quota-window-pins";
import { Pin } from "lucide-react";
import { UsageMeter } from "./UsageMeter";
import type { UsageWindow } from "../../shared/api/provider-usage";
import { msg } from "../../shared/i18n/use-translate";
import { Hint } from "../../shared/ui/Hint";
import {
  quotaGroups,
  quotaPace,
  quotaPercent,
  quotaPeriodLabel,
  localizeQuotaLabel,
  resetTime,
} from "./usage-format";

export function QuotaWindows({
  id,
  windows,
  remaining,
  now,
  updatedAt,
  message,
}: {
  id: string;
  windows: UsageWindow[];
  remaining: boolean;
  now: number;
  updatedAt?: number;
  message: string;
}) {
  const pin = useQuotaWindowPins((s) => s[id]);
  const choice = getPinnedQuotaWindow(windows, pin);
  if (!windows.length)
    return <div className="text-muted-foreground">{message}</div>;
  const groups =
    id === "antigravity"
      ? quotaGroups(windows)
      : [{ group: "", label: "", windows }];
  return groups.flatMap(({ group, label, windows: buckets }) =>
    buckets.map((w, index) => {
      const translated = quotaPeriodLabel(w);
      const title = label
        ? [label, translated].filter(Boolean).join(" · ")
        : localizeQuotaLabel(w.label || translated || msg("Usage"));
      const value = quotaPercent(w, remaining);
      const pace = quotaPace(w, updatedAt, now);
      const reset = resetTime(w.resetsAt, now, true);
      const resetLabel =
        reset &&
        (reset === "now" ? msg("Resets now") : msg("Resets in ") + reset);
      const eta =
        pace?.exhaustion && pace.exhaustion > now
          ? resetTime(pace.exhaustion / 1000, now, true)
          : "";
      const ahead = pace && w.usedPercent > pace.elapsed;
      const pinned = choice === w;
      const pinLabel = pinned
        ? msg("Show the lowest remaining limit")
        : msg("Pin {{limit}} in the status bar", { limit: title });
      return (
        <div className="quota-window" key={group + ":" + index}>
          {(windows.length > 1 || pinned) && (!w.resetsAt || w.resetsAt * 1000 > now) ? (
            <Hint label={pinLabel}>
              <button
                type="button"
                className="quota-pin"
                aria-label={pinLabel}
                aria-pressed={pinned}
                onClick={() => pinQuotaWindow(id, pinned ? undefined : w)}
              >
                <span>{title}</span>
                <Pin size={11} />
              </button>
            </Hint>
          ) : (
            <span>{title}</span>
          )}
          <UsageMeter
            label={title}
            value={value}
            usedPercent={w.usedPercent}
            className="h-1.5 w-full"
            pace={
              pace ? (remaining ? 100 - pace.elapsed : pace.elapsed) : undefined
            }
          />
          <span className="quota-percent">{value}%</span>
          <small>
            {resetLabel}
            {pace && (
              <span data-ahead={ahead}>
                {" · "}
                {eta
                  ? msg("At this pace, runs out in ~{{duration}}", {
                      duration: eta,
                    })
                  : w.usedPercent >= 100
                    ? msg("Limit reached")
                    : ahead
                      ? msg("Ahead of pace")
                      : msg("On pace")}
              </span>
            )}
          </small>
        </div>
      );
    }),
  );
}
