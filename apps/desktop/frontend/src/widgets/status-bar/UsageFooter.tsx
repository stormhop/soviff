import { TriangleAlert } from "lucide-react";
import { UsageMeter } from "./UsageMeter";
import { msg } from "../../shared/i18n/use-translate";
import { Fragment, useLayoutEffect, useRef, useState } from "react";
import type { UsageWindow } from "../../shared/api/provider-usage";
import { AgentIcon } from "../../shared/ui/agent-icon";
import { DropdownMenuTrigger } from "../../shared/ui/dropdown-menu";
import {
  footerWindows,
  quotaGroups,
  quotaPercent,
  quotaPeriodLabel,
  resetTime,
  shortestFirst,
  headerQuotas,
} from "./usage-format";

type Row = { id: string; top: UsageWindow | null; windows: UsageWindow[]; choice?: UsageWindow; failure?: string };
type Format = "full" | "text" | "headline" | "bar" | "minimal";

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
        const period = quotaPeriodLabel(w, true);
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
            data-quota={row.id}
            className="quota-provider"
            data-hot={(row.top?.usedPercent ?? 0) >= 80}
          >
            <AgentIcon agent={row.id} className="size-3.5 shrink-0" />
            {!row.top ? (
              !row.failure && <span aria-label={msg("Usage unavailable")}>—</span>
            ) : format === "minimal" ? (
              <span>{quotaPercent(row.top, remaining)}%</span>
            ) : format === "bar" ? (
              <>
                <UsageMeter
                  className="usage-footer-meter quota-bar-meter"
                  value={quotaPercent(row.top, remaining)}
                  usedPercent={row.top.usedPercent}
                />
                <span className="quota-bar-percent">{quotaPercent(row.top, remaining)}%</span>
              </>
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
                            <em>{quotaPeriodLabel(w, true)}</em>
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
            {row.failure && <TriangleAlert className="quota-alert" role="img" aria-label={msg("Could not update")} />}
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
  active,
  selected,
}: {
  rows: Row[];
  detailed: boolean;
  remaining: boolean;
  now: number;
  active?: string;
  selected?: string[];
}) {
  const preferred = headerQuotas(
    rows.map((row) => ({ ...row, used: row.top?.usedPercent ?? -1 })),
    active,
    selected,
  );
  const visibleRows = preferred.visible;
  const omittedBySelection = rows.length - visibleRows.length;
  const measure = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState<{ format: Format; omitted: string[] }>({
    format: "full",
    omitted: [],
  });
  useLayoutEffect(() => {
    const probes = measure.current;
    const slot = probes?.parentElement;
    const region = slot?.parentElement;
    if (!probes || !slot || !region) return;
    const [full, text, headline, bar, minimal, overflow] = Array.from(
      probes.children,
    ) as HTMLElement[];
    const resize = () => {
      const spacing = parseFloat(getComputedStyle(region).columnGap) || 0;
      const room = Array.from(region.children).reduce((available, element) => {
        if (element === slot || !element.getClientRects().length) return available;
        return available - element.getBoundingClientRect().width - spacing;
      }, region.clientWidth);
      const gap = parseFloat(getComputedStyle(minimal).columnGap) || 0;
      const narrativeWidth = full.getBoundingClientRect().width;

      const format: Format = detailed
        ? narrativeWidth <= room
          ? "full"
          : text.getBoundingClientRect().width <= room
            ? "text"
            : headline.getBoundingClientRect().width <= room
              ? "headline"
              : "minimal"
        : bar.getBoundingClientRect().width <= room
          ? "bar"
          : "minimal";
      const omitted: string[] = [];
      let width = minimal.getBoundingClientRect().width;
      if (format === "minimal" && width > room) {
        width += overflow.getBoundingClientRect().width + gap;
        const providerWidths = Array.from(
          minimal.querySelectorAll<HTMLElement>("[data-provider]"),
        );
        const order = visibleRows
          .map((row, i) => ({ primary: row.id === preferred.primary?.id, i }))
          .reverse()
          .sort((a, b) => Number(a.primary) - Number(b.primary));
        for (const { i } of order) {
          omitted.push(visibleRows[i].id);
          width -=
            providerWidths[i].getBoundingClientRect().width +
            gap;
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
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(resize);
    });
    for (const element of [region, full, text, headline, bar, minimal, overflow]) observer.observe(element);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [detailed, visibleRows, remaining, now]);
  const props = { rows: visibleRows, detail: detailed, remaining, now };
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
              rows={visibleRows.filter((row) => !layout.omitted.includes(row.id))}
              hidden={omittedBySelection + layout.omitted.length}
            />
          ) : (
            msg("Limits")
          )}
        </button>
      </DropdownMenuTrigger>
      <div ref={measure} className="usage-footer-measures" aria-hidden inert>
        <span className="usage-roster-trigger" data-detailed={detailed} data-format="full">
          <UsageStrip {...props} format="full" />
        </span>
        <span className="usage-roster-trigger" data-detailed={detailed} data-format="text">
          <UsageStrip {...props} format="text" />
        </span>
        <span className="usage-roster-trigger" data-detailed={detailed} data-format="headline">
          <UsageStrip {...props} format="headline" />
        </span>
        <span className="usage-roster-trigger" data-detailed={detailed} data-format="bar">
          <UsageStrip {...props} format="bar" />
        </span>
        <span className="usage-roster-trigger" data-detailed={detailed} data-format="minimal">
          <UsageStrip {...props} format="minimal" />
        </span>
        <span>+{rows.length}</span>
      </div>
    </div>
  );
}
