import { useState } from "react";
import { useSettingsStore } from "../../../../entities/settings/model/settings-store";
import type { Stats, UsageWindow } from "../../../../shared/api/usage-stats";
import { currentLanguage } from "../../../../shared/i18n/language";
import { msg } from "../../../../shared/i18n/use-translate";
import { Button } from "../../../../shared/ui/button";
import { UsageMeter } from "../../../../widgets/status-bar/UsageMeter";
import { localizeQuotaLabel, quotaPeriodLabel } from "../../../../widgets/status-bar/usage-format";

function windowName(w: UsageWindow) {
  return w.label ? localizeQuotaLabel(w.label) : quotaPeriodLabel(w);
}
const timestamp = (value: number) =>
  new Date(value * 1000).toLocaleString(currentLanguage(), {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
export function UsageLimits({ data }: { data: Stats }) {
  const remaining = useSettingsStore((state) => state.settings.usageRemaining);
  const [page, setPage] = useState(0);
  const history = data.history || [];
  const current = Math.min(
    page,
    Math.max(0, Math.ceil(history.length / 12) - 1),
  );
  return (
    <section className="usage-limits">
      <header>
        <h2>{msg("Account limits")}</h2>
        <small>
          {data.account === "System profile"
            ? msg("System default")
            : data.account}
        </small>
      </header>
      {data.windows?.length ? (
        data.windows.map((w, index) => (
          <div className="usage-window" key={index}>
            <span>{windowName(w)}</span>
            <UsageMeter
              value={remaining ? 100 - w.usedPercent : w.usedPercent}
              usedPercent={w.usedPercent}
              label={windowName(w)}
              className="w-full h-1.5"
            />
            <strong>
              {Math.round(remaining ? 100 - w.usedPercent : w.usedPercent)}
              {msg(remaining ? "% remaining" : "% used")}
            </strong>
            <small>
              {w.resetsAt > 0
                ? msg("Resets ") + timestamp(w.resetsAt)
                : msg("Reset unavailable")}
            </small>
          </div>
        ))
      ) : (
        <small>{msg("No current quota reading.")}</small>
      )}
      <details>
        <summary>
          {msg("Window history (")}
          {data.history?.length || 0})
        </summary>
        <div className="usage-history">
          {history.slice(current * 12, (current + 1) * 12).map((w) => (
            <div key={w.windowDurationMins + "-" + w.resetsAt}>
              {windowName(w)} · {Math.round(w.usedPercent)}
              {msg("% used · Reset")} {timestamp(w.resetsAt)}
            </div>
          ))}
          {!data.history?.length && (
            <small>{msg("No windows recorded in this period.")}</small>
          )}
        </div>
        {history.length > 12 && (
          <div className="usage-history-nav">
            <Button
              size="xs"
              variant="outline"
              disabled={!current}
              onClick={() => setPage(current - 1)}
            >
              {msg("Newer")}
            </Button>
            <span>
              {current + 1} / {Math.ceil(history.length / 12)}
            </span>
            <Button
              size="xs"
              variant="outline"
              disabled={(current + 1) * 12 >= history.length}
              onClick={() => setPage(current + 1)}
            >
              {msg("Older")}
            </Button>
          </div>
        )}
      </details>
    </section>
  );
}
