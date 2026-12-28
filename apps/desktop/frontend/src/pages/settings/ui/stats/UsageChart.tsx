import { useState, type KeyboardEvent, type PointerEvent } from "react";
import { msg } from "../../../../shared/i18n/use-translate";
import { axis, chartHeight, chartWidth, heightOf, linePath } from "./chart-geometry";
import type { ProviderLook } from "./use-provider-looks";
import { compact, compactMoney, money, periodLabel, valueOf, type Metric, type Summary } from "./usage-summary";

export function UsageChart({ series, providers, metric, look }: {
  series: Summary["series"];
  providers: Summary["providers"];
  metric: Metric;
  look: (id: string) => ProviderLook;
}) {
  const [active, setActive] = useState<number | null>(null);
  const read = (entry: Summary["series"][number], id: string) => {
    const totals = entry.providers.get(id);
    return totals ? valueOf(totals, metric) : 0;
  };
  const peak = Math.max(0, ...series.flatMap((entry) => providers.map(({ id }) => read(entry, id))));
  const { max, ticks } = axis(peak, metric === "cost" ? 0.01 : 1);
  const step = chartWidth / Math.max(1, series.length - 1);
  const format = metric === "cost" ? money : compact;
  const tickLabel = metric === "cost" ? compactMoney : compact;
  const lines = providers.map(({ id }) => ({
    id,
    color: look(id).color,
    path: linePath(series.map((entry, index) => ({ x: index * step, y: heightOf(read(entry, id), max) }))),
  }));
  const last = series.length - 1;
  const hovered = active === null ? undefined : series[Math.min(active, last)];
  const position = active === null ? 0 : Math.min(active, last) / Math.max(1, last);

  function point(event: PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width) setActive(Math.max(0, Math.min(last, Math.round(((event.clientX - box.left) / box.width) * last))));
  }

  function move(event: KeyboardEvent<HTMLDivElement>) {
    const current = active ?? last;
    const next = { ArrowLeft: current - 1, ArrowRight: current + 1, Home: 0, End: last }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setActive(Math.max(0, Math.min(last, next)));
  }

  return (
    <div className="usage-chart">
      <div className="usage-chart-axis" aria-hidden="true">
        {ticks.map((tick) => (
          <span key={tick} style={{ top: (heightOf(tick, max) / chartHeight) * 100 + "%" }}>{tick ? tickLabel(tick) : "0"}</span>
        ))}
      </div>
      <div
        className="usage-chart-plot"
        role="slider"
        tabIndex={0}
        aria-label={msg("Usage over time")}
        aria-valuemin={0}
        aria-valuemax={last}
        aria-valuenow={active ?? last}
        aria-valuetext={[hovered ?? series[last]].map((entry) => `${periodLabel(entry.period)}: ${format(valueOf(entry.totals, metric))}`)[0]}
        onPointerMove={point}
        onPointerLeave={() => setActive(null)}
        onKeyDown={move}
        onFocus={(event) => event.currentTarget.matches(":focus-visible") && setActive(last)}
        onBlur={() => setActive(null)}
      >
        <svg viewBox={`0 0 ${chartWidth} ${chartHeight}`} preserveAspectRatio="none" aria-hidden="true">
          {ticks.map((tick) => (
            <line key={tick} className="usage-chart-grid" x1={0} x2={chartWidth} y1={heightOf(tick, max)} y2={heightOf(tick, max)} />
          ))}
          {lines.map(({ id, color, path }) => path && (
            <path key={id} d={`${path} L${chartWidth},${chartHeight} L0,${chartHeight} Z`} fill={color} fillOpacity={0.12} />
          ))}
          {lines.map(({ id, color, path }) => (
            <path key={id} data-usage-line={id} d={path} fill="none" stroke={color} strokeWidth={2} vectorEffect="non-scaling-stroke" />
          ))}
          {hovered && <line className="usage-chart-cursor" x1={position * chartWidth} x2={position * chartWidth} y1={0} y2={chartHeight} />}
        </svg>
        {hovered && (
          <div className="usage-chart-tip" style={position > 0.5 ? { right: `calc(${(1 - position) * 100}% + 12px)` } : { left: `calc(${position * 100}% + 12px)` }}>
            <span>{periodLabel(hovered.period)}</span>
            <dl>
              {providers.map(({ id }) => (
                <div key={id}>
                  <dt><i style={{ backgroundColor: look(id).color }} />{look(id).label}</dt>
                  <dd>{format(read(hovered, id))}</dd>
                </div>
              ))}
              {providers.length > 1 && (
                <div className="usage-chart-tip-total">
                  <dt>{msg("Total")}</dt>
                  <dd>{format(valueOf(hovered.totals, metric))}</dd>
                </div>
              )}
            </dl>
          </div>
        )}
      </div>
      <div className="usage-chart-dates" aria-hidden="true">
        {[0, Math.floor(last / 2), last].map((index) => <span key={index}>{periodLabel(series[index].period)}</span>)}
      </div>
    </div>
  );
}
