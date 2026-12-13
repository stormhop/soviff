import { useSettingsStore } from "../../entities/settings/model/settings-store";
import type { UsageWindow } from "../../shared/api/provider-usage";
import { msg } from "../../shared/i18n/use-translate";
import { AgentIcon } from "../../shared/ui/agent-icon";
import { headerQuotas } from "./usage-format";

type HeaderQuota = {
  id: string;
  choice?: UsageWindow;
  used: number;
  percent: number;
  period: string;
  group?: string;
};

export function HeaderUsageStrip({ rows, active }: { rows: HeaderQuota[]; active?: string }) {
  const { headerProviders, usageDetailed, usageRemaining } = useSettingsStore((s) => s.settings);
  const { primary, visible } = headerQuotas(rows, active, headerProviders);
  const label = usageRemaining ? msg("Remaining") : msg("Used");
  return (
    <>
      {visible.length ? <span className="workspace-usage-label">{label}</span> : msg("Limits")}
      {visible.map((row) => (
        <span className="workspace-quota" key={row.id} data-quota={row.id} data-primary={row === primary || undefined}>
          <AgentIcon agent={row.id} />
          {usageDetailed && row.group && <span className="workspace-quota-group">{row.group}</span>}
          <span data-low={row.used >= 80 || undefined}>{row.percent}%</span>
          {usageDetailed && row.period && <span className="workspace-quota-period">{row.period}</span>}
        </span>
      ))}
      {rows.length > visible.length && <span className="workspace-usage-extra">+{rows.length - visible.length}</span>}
      {rows.length > 1 && <span className="workspace-usage-extra" data-compact>+{rows.length - 1}</span>}
    </>
  );
}
