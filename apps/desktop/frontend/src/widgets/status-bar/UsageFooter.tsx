import { UsageMeter } from "./UsageMeter";
import { msg, t } from "../../shared/i18n/use-translate";
import { Fragment, useLayoutEffect, useRef, useState } from "react";
import type { UsageWindow } from "../../shared/api/provider-usage";
import { AgentIcon } from "../../shared/ui/agent-icon";
import { DropdownMenuTrigger } from "../../shared/ui/dropdown-menu";
import {
  footerWindows,
  quotaGroups,
  quotaPercent,
  quotaPeriod,
  resetTime,
  shortestFirst,
} from "./usage-format";

type Row = { id: string; top: UsageWindow | null; windows: UsageWindow[] };
type Format = "full" | "text" | "headline" | "minimal";

function WindowSummary({
  row,
  remaining,
  now,
}: {
  row: Row;
  remaining: boolean;
  now: number;
}) {
  const grouped = row.id === "antigravity";
  const groups = grouped
    ? quotaGroups(row.windows)
    : [{ group: "", label: "", windows: row.windows }];
  return groups.map(({ group, label, windows }, i) => (
    <Fragment key={group}>
      {i > 0 && <span aria-hidden className="h-3 w-px shrink-0 bg-border" />}
      {label && (
        <span data-quota-group={group} className="max-w-[120px] truncate">
          {label}
        </span>
      )}
      {[...windows].sort(shortestFirst).map((w, j) => {
        const time = resetTime(w.resetsAt, now, true);
        const reset = time === "now" ? msg("now") : time;
        const period = t(
          "Short quota " + quotaPeriod(w, true),
          quotaPeriod(w, true),
        );
        const caption = grouped
          ? [period, w.usedPercent >= 80 && reset ? "(" + reset + ")" : ""]
              .filter(Boolean)
              .join(" ")
          : reset;
        return (
          <Fragment key={j}>
            {j > 0 && <span className="text-muted-foreground">·</span>}
            <span>
              {[quotaPercent(w, remaining) + "%", caption]
                .filter(Boolean)
                .join(" ")}
            </span>
          </Fragment>
        );
      })}
    </Fragment>
  ));
}

export function UsageStrip({
  rows,
  detail,
  format,
  remaining,
  now,
  hidden = 0,
}: {
  rows: Row[];
  detail: boolean;
  format: Format;
  remaining: boolean;
  now: number;
  hidden?: number;
}) {
  return (
    <>
      {rows.length > 0 && format !== "minimal" && (
        <span className="quota-mode">
          {msg(remaining ? "Remaining" : "Used")}
        </span>
      )}
      {rows.map((row) => {
        const windows = footerWindows(row.windows);
        const resetMinutes = Math.max(
          0,
          Math.floor(((row.top?.resetsAt ?? 0) * 1000 - now) / 60000),
        );
        return (
          <span
            key={row.id}
            data-provider={row.id}
            className="quota-provider"
            data-hot={(row.top?.usedPercent ?? 0) >= 80}
          >
            <AgentIcon agent={row.id} className="size-[15px] shrink-0" />
            {!row.top ? (
              <span aria-label={msg("Usage unavailable")}>—</span>
            ) : format === "minimal" ? (
              <span>{quotaPercent(row.top, remaining)}%</span>
            ) : (
              <>
                {format !== "text" && (
                  <span
                    className="quota-mini"
                    data-summary={detail && format === "full"}
                  >
                    {windows.map((w, i) => (
                      <Fragment key={i}>
                        <UsageMeter
                          className="usage-footer-meter"
                          value={quotaPercent(w, remaining)}
                          usedPercent={w.usedPercent}
                        />
                        {(!detail || format === "headline") && (
                          <span
                            className="quota-caption"
                            data-hot={w.usedPercent >= 80}
                          >
                            {quotaPercent(w, remaining)}%{" "}
                            <em>
                              {t(
                                "Short quota " + quotaPeriod(w, true),
                                quotaPeriod(w, true),
                              )}
                            </em>
                          </span>
                        )}
                      </Fragment>
                    ))}
                  </span>
                )}
                {!detail && row.top.usedPercent >= 80 && resetMinutes > 0 && (
                  <span className="quota-reset">
                    ↻ {Math.floor(resetMinutes / 60)}:
                    {String(resetMinutes % 60).padStart(2, "0")}
                  </span>
                )}
                {detail && format !== "headline" && (
                  <WindowSummary row={row} remaining={remaining} now={now} />
                )}
              </>
            )}
          </span>
        );
      })}
      {hidden > 0 && <span>+{hidden}</span>}
    </>
  );
}

export function UsageFooter({
  rows,
  detailed,
  remaining,
  now,
}: {
  rows: Row[];
  detailed: boolean;
  remaining: boolean;
  now: number;
}) {
  const measure = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState<{ format: Format; omitted: string[] }>({
    format: "full",
    omitted: [],
  });
  useLayoutEffect(() => {
    const probes = measure.current;
    const slot = probes?.parentElement;
    const left = slot?.parentElement;
    if (!probes || !slot || !left) return;
    const [full, text, headline, minimal, overflow] = Array.from(
      probes.children,
    ) as HTMLElement[];
    function resize() {
      if (!left || !slot) return;
      const siblings = Array.from(left.children).filter(
        (el) => el !== slot && el.getClientRects().length,
      );
      const gap = parseFloat(getComputedStyle(left).columnGap) || 0;
      const room =
        left.clientWidth -
        siblings.reduce(
          (width, el) => width + el.getBoundingClientRect().width + gap,
          0,
        );
      const narrativeWidth = full.getBoundingClientRect().width;

      const format =
        detailed && narrativeWidth <= room
          ? "full"
          : detailed && text.getBoundingClientRect().width <= room
            ? "text"
            : headline.getBoundingClientRect().width <= room
              ? "headline"
              : "minimal";
      const omitted: string[] = [];
      let width = minimal.getBoundingClientRect().width;
      if (format === "minimal" && width > room) {
        width += overflow.getBoundingClientRect().width + gap;
        const providerWidths = Array.from(
          minimal.querySelectorAll<HTMLElement>("[data-provider]"),
        );
        const order = rows
          .map((row, i) => ({ urgency: (row.top?.usedPercent ?? 0) >= 80, i }))
          .reverse();
        order.sort((a, b) => Number(a.urgency) - Number(b.urgency));
        for (const { i } of order) {
          omitted.push(rows[i].id);
          width -=
            providerWidths[i].getBoundingClientRect().width +
            parseFloat(getComputedStyle(minimal).columnGap);
          if (width <= room) break;
        }
      }
      setLayout((prev) =>
        prev.format === format && prev.omitted.join() === omitted.join()
          ? prev
          : { format, omitted },
      );
    }
    resize();
    const observer = new ResizeObserver(resize);
    for (const element of [
      left,
      full,
      text,
      headline,
      minimal,
      ...left.children,
    ])
      observer.observe(element);
    return () => observer.disconnect();
  }, [detailed, rows, remaining, now]);
  const props = { rows, detail: detailed, remaining, now };
  return (
    <div className="usage-footer-slot">
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={msg("Usage")}
          className="usage-roster-trigger"
          data-detailed={detailed}
          data-format={layout.format}
        >
          {rows.length ? (
            <UsageStrip
              {...props}
              format={layout.format}
              rows={rows.filter((row) => !layout.omitted.includes(row.id))}
              hidden={layout.omitted.length}
            />
          ) : (
            msg("Usage")
          )}
        </button>
      </DropdownMenuTrigger>
      <div ref={measure} className="usage-footer-measures" aria-hidden inert>
        <span className="usage-roster-trigger" data-detailed={detailed}>
          <UsageStrip {...props} format="full" />
        </span>
        <span className="usage-roster-trigger" data-detailed={detailed}>
          <UsageStrip {...props} format="text" />
        </span>
        <span className="usage-roster-trigger" data-detailed={detailed}>
          <UsageStrip {...props} format="headline" />
        </span>
        <span className="usage-roster-trigger" data-detailed={detailed}>
          <UsageStrip {...props} format="minimal" />
        </span>
        <span>+{rows.length}</span>
      </div>
    </div>
  );
}
