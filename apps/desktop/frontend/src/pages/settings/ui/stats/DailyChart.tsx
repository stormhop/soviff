import { currentLanguage } from "../../../../shared/i18n/language";
import { msg } from "../../../../shared/i18n/use-translate";
import { useLayoutEffect, useRef, useState } from "react";
import { Toggle } from "../../../../shared/ui/toggle";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../../../shared/ui/tooltip";
import { compact, providerName, type summarize } from "./usage-summary";

const providerColors = ["bg-sky-500", "bg-violet-500", "bg-emerald-500", "bg-amber-500"];

export function DailyChart({
  series,
  providers,
}: Pick<ReturnType<typeof summarize>, "series" | "providers">) {
  const scroller = useRef<HTMLDivElement>(null);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  const visible = providers.filter((key) => !hidden.has(key));
  const dayTotal = (day: typeof series[number]) =>
    visible.reduce((sum, key) => sum + (day.counts.get(key) ?? 0), 0);
  const maximum = Math.max(1, ...series.map(dayTotal));
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollLeft = scroller.current.scrollWidth;
  }, [series.length, providers.length]);
  return (
    <section className="usage-chart">
      <h2 id="daily-tokens">{msg("Daily tokens")}</h2>
      {!providers.length ? (
        <p className="rounded-lg border border-dashed border-border/60 px-4 py-5 text-xs text-muted-foreground">{msg("No usage in this period.")}</p>
      ) : (
        <>
          <div className="scrollbar-sleek overflow-x-auto overflow-y-hidden [scrollbar-gutter:auto]" ref={scroller}>
            <div className="grid h-56 grid-flow-col auto-cols-[max(3rem,calc((100%-6.75rem)/10))] items-end gap-3">
              {series.map((entry) => (
                <div data-usage-day={entry.day} key={entry.day} className="flex h-full min-w-0 flex-col justify-end gap-2">
                  <span className="text-center text-[11px] text-muted-foreground">{compact(dayTotal(entry))}</span>
                  <div className="flex min-h-0 flex-1 items-end justify-center">
                    <div className="flex h-full w-full max-w-12 flex-col-reverse overflow-hidden rounded-t-sm bg-muted/60">
                      {providers.map((provider, i) => {
                        const value = entry.counts.get(provider) ?? 0;
                        if (!value || hidden.has(provider)) return null;
                        const label = providerName(provider) + " · " + value.toLocaleString(currentLanguage()) + msg(" tokens");
                        return (
                          <Tooltip key={provider}>
                            <TooltipTrigger asChild>
                              <div tabIndex={0} aria-label={entry.day + " · " + label}
                                className={providerColors[i % providerColors.length]}
                                style={{ height: (value / maximum) * 100 + "%" }}
                              />
                            </TooltipTrigger>
                            <TooltipContent side="top" sideOffset={8}>{entry.day}{msg(" UTC")}<br />{label}</TooltipContent>
                          </Tooltip>
                        );
                      })}
                    </div>
                  </div>
                  <span className="text-center text-[11px] text-muted-foreground">{entry.day.slice(5)}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {providers.map((provider, i) => (
              <Toggle key={provider} variant="chip" size="xs" pressed={!hidden.has(provider)}
                disabled={!hidden.has(provider) && visible.length === 1}
                onPressedChange={() => setHidden((current) => {
                  const next = new Set(current);
                  if (!next.delete(provider)) next.add(provider);
                  return next;
                })}
              >
                <span className={`size-2 rounded-full ${providerColors[i % providerColors.length]} ${hidden.has(provider) ? "opacity-30" : ""}`} />
                {providerName(provider)}
              </Toggle>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
