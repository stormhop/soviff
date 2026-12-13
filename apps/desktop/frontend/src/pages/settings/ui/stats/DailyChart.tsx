import { currentLanguage } from "../../../../shared/i18n/language";
import { msg } from "../../../../shared/i18n/use-translate";
import { useLayoutEffect, useRef, useState } from "react";
import { useProvidersQuery } from "../../../../shared/api/query-client";
import { isAntigravity } from "../../../../entities/provider/model/types";
import { Toggle } from "../../../../shared/ui/toggle";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "../../../../shared/ui/tooltip";
import {
  compact,
  providerColors,
  providerName,
  type summarize,
} from "./usage-summary";

export function DailyChart({
  series,
  providers,
}: Pick<ReturnType<typeof summarize>, "series" | "providers">) {
  const catalog = useProvidersQuery(true);
  function labelFor(id: string) {
    return (
      catalog.data?.find((agent) => agent.id === id)?.name || providerName(id)
    );
  }
  function colorFor(id: string) {
    const agent = catalog.data?.find((item) => item.id === id);
    if (agent && isAntigravity(agent)) return providerColors.antigravity;
    return (
      providerColors[id] ||
      ["var(--status-success)", "var(--status-merged)", "var(--status-warning)"][providers.indexOf(id) % 3]
    );
  }
  const scroller = useRef<HTMLDivElement>(null);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  const visible = providers.filter((key) => !hidden.has(key));
  const dayTotal = (day: (typeof series)[number]) =>
    visible.reduce((sum, key) => sum + (day.counts.get(key) ?? 0), 0);
  const maximum = Math.max(1, ...series.map(dayTotal));
  useLayoutEffect(() => {
    if (scroller.current)
      scroller.current.scrollLeft = scroller.current.scrollWidth;
  }, [series.length, providers.length]);
  return (
    <section className="usage-chart">
      <header>
        <h2 id="daily-tokens">
          {msg("Daily tokens")}{" "}
          <small>· {msg("{{n}} d", { n: series.length })}</small>
        </h2>
        <div className="ml-auto flex flex-wrap gap-1">
          {providers.map((provider) => (
            <Toggle
              key={provider}
              variant="chip"
              size="xs"
              pressed={!hidden.has(provider)}
              disabled={!hidden.has(provider) && visible.length === 1}
              onPressedChange={() =>
                setHidden((current) => {
                  const next = new Set(current);
                  if (!next.delete(provider)) next.add(provider);
                  return next;
                })
              }
            >
              <span
                className={`size-2 rounded-full ${hidden.has(provider) ? "opacity-30" : ""}`}
                style={{
                  backgroundColor: colorFor(provider),
                }}
              />
              <span className="truncate">{labelFor(provider)}</span>
            </Toggle>
          ))}
        </div>
      </header>
      {!providers.length ? (
        <p className="rounded-lg border border-dashed border-border/60 px-4 py-5 text-xs text-muted-foreground">
          {msg("No usage in this period.")}
        </p>
      ) : (
        <>
          <div
            className="scrollbar-sleek overflow-x-auto overflow-y-hidden [scrollbar-gutter:auto]"
            ref={scroller}
          >
            <div
              className="usage-timeline"
              style={{ minWidth: series.length * 7 - 3 }}
            >
              <div className="usage-bars">
                {series.map((entry) => (
                  <div
                    data-usage-day={entry.day}
                    key={entry.day}
                    className="flex h-full min-w-0 flex-col justify-end"
                  >
                    <div className="flex h-full flex-col-reverse overflow-hidden rounded-t-sm">
                      {providers.map((provider) => {
                        const value = entry.counts.get(provider) ?? 0;
                        if (!value || hidden.has(provider)) return null;
                        const label =
                          compact(dayTotal(entry)) +
                          " · " +
                          labelFor(provider) +
                          " · " +
                          value.toLocaleString(currentLanguage()) +
                          msg(" tokens");
                        return (
                          <Tooltip key={provider}>
                            <TooltipTrigger asChild>
                              <div
                                tabIndex={0}
                                aria-label={entry.day + " · " + label}
                                style={{
                                  height: (value / maximum) * 100 + "%",
                                  backgroundColor: colorFor(provider),
                                }}
                              />
                            </TooltipTrigger>
                            <TooltipContent side="top" sideOffset={8}>
                              {entry.day}
                              {msg(" UTC")}
                              <br />
                              {label}
                            </TooltipContent>
                          </Tooltip>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
              <div className="usage-axis">
                {[0, 1, 2, 3].map((tick) => {
                  const day =
                    series[Math.round(((series.length - 1) * tick) / 3)].day;
                  return (
                    <span key={day}>
                      {new Date(day + "T00:00:00Z").toLocaleDateString(
                        currentLanguage(),
                        { month: "short", day: "numeric", timeZone: "UTC" },
                      )}
                    </span>
                  );
                })}
              </div>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
