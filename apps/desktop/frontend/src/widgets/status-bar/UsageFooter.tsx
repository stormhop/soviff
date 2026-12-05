import { msg } from "../../shared/i18n/use-translate";
import { UsageMeter } from "./UsageMeter";
import { Fragment, useLayoutEffect, useRef, useState } from "react";
import type { UsageWindow } from "../../shared/api/provider-usage";
import { AgentIcon } from "../../shared/ui/agent-icon";
import { DropdownMenuTrigger } from "../../shared/ui/dropdown-menu";
import {
  quotaGroups,
  quotaPercent,
  quotaPeriod,
  resetTime,
  shortestFirst,
} from "./usage-format";

type Row = { id: string; top: UsageWindow | null; windows: UsageWindow[] };
type Format = "full" | "text" | "headline";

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
        const reset = resetTime(w.resetsAt, now);
        const period = quotaPeriod(w, true);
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

function FooterContents({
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
      <span className="inline-flex items-center gap-3.5 text-muted-foreground">
        {remaining ? msg("Remaining") : msg("Used")}
        {!detail && (
          <span aria-hidden className="h-3 w-px bg-muted-foreground/60" />
        )}
      </span>
      {rows.map((row) => (
        <span
          key={row.id}
          data-provider={row.id}
          className="inline-flex items-center gap-1.5 text-foreground"
        >
          <AgentIcon agent={row.id} className="size-3 shrink-0" />
          {!row.top ? (
            <span aria-label={msg("Usage unavailable")}>—</span>
          ) : format === "headline" ? (
            <span>
              {quotaPercent(row.top, remaining)}
              <span className={detail ? undefined : "text-[0.82em] opacity-70"}>
                %
              </span>
            </span>
          ) : (
            <>
              {format === "full" && (
                <UsageMeter
                  value={quotaPercent(row.top, remaining)}
                  className="usage-footer-meter h-[6px] w-[48px]"
                />
              )}
              <WindowSummary row={row} remaining={remaining} now={now} />
            </>
          )}
        </span>
      ))}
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
    const [full, headline, overflow] = Array.from(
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
      const stripBarsWidth =
        full.querySelectorAll(".usage-footer-meter").length * 54;
      const format =
        detailed && narrativeWidth <= room
          ? "full"
          : detailed && narrativeWidth - stripBarsWidth <= room
            ? "text"
            : "headline";
      const omitted: string[] = [];
      let width = headline.getBoundingClientRect().width;
      if (format === "headline" && width > room) {
        width += overflow.getBoundingClientRect().width + gap;
        const providerWidths = Array.from(
          headline.querySelectorAll<HTMLElement>("[data-provider]"),
        );
        const order = rows
          .map((row, i) => ({ urgency: (row.top?.usedPercent ?? 0) >= 80, i }))
          .reverse();
        order.sort((a, b) => Number(a.urgency) - Number(b.urgency));
        for (const { i } of order) {
          omitted.push(rows[i].id);
          width -=
            providerWidths[i].getBoundingClientRect().width +
            parseFloat(getComputedStyle(headline).columnGap);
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
    for (const element of [left, full, headline, ...left.children])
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
        >
          {rows.length ? (
            <FooterContents
              {...props}
              format={detailed ? layout.format : "headline"}
              rows={rows.filter((row) => !layout.omitted.includes(row.id))}
              hidden={layout.omitted.length}
            />
          ) : msg("Usage")}
        </button>
      </DropdownMenuTrigger>
      <div ref={measure} className="usage-footer-measures" aria-hidden inert>
        <span className="usage-roster-trigger" data-detailed={detailed}>
          <FooterContents {...props} format="full" />
        </span>
        <span className="usage-roster-trigger" data-detailed={detailed}>
          <FooterContents {...props} format="headline" />
        </span>
        <span>+{rows.length}</span>
      </div>
    </div>
  );
}
