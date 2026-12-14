import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import type { UsageWindow } from "../../../shared/api/provider-usage";
import { msg, t } from "../../../shared/i18n/use-translate";
import { UsageMeter } from "../../../widgets/status-bar/UsageMeter";
import {
  availableWindows,
  quotaPercent,
  quotaPeriod,
  resetTime,
} from "../../../widgets/status-bar/usage-format";

export function AccountWindows({
  windows,
}: {
  windows?: UsageWindow[] | null;
}) {
  const remaining = useSettingsStore((state) => state.settings.usageRemaining);
  const current = availableWindows(windows ?? null, Date.now());
  if (!current.length)
    return (
      <small className="account-no-usage text-muted-foreground">
        {msg("No usage data yet")}
      </small>
    );
  return (
    <ul className="account-windows">
      {current.map((window, index) => {
        const period = quotaPeriod(window);
        const group = window.group ?? window.label?.split(" · ")[0];
        const periodLabel =
          period === "Five Hour"
            ? t("Quota 5h", "5h")
            : t("Quota " + period, period);
        const label =
          period && (window.group || window.label?.includes(" · "))
            ? [group, periodLabel].filter(Boolean).join(" · ")
            : periodLabel || window.label || msg("Usage");
        const percent = quotaPercent(window, remaining);
        const reset = resetTime(window.resetsAt, Date.now(), true);
        return (
          <li key={index}>
            <span>
              {label}
              {reset && (
                <small className="block">
                  {msg("Resets ")}
                  {reset === "now"
                    ? msg("now")
                    : msg("in {{v0}}", { v0: reset })}
                </small>
              )}
            </span>
            <UsageMeter
              className="h-[5px] w-20"
              value={percent}
              usedPercent={window.usedPercent}
              label={label}
            />
            <span>
              {percent}{remaining ? msg("% remaining") : msg("% used")}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
