import { useEffect, useState } from "react";
import { create } from "zustand";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { useProvidersQuery } from "../../shared/api/query-client";
import { useThreadsStore } from "../../entities/session/model/threads-store";
import { useWorkspaceStore } from "../../entities/ui-layout/model/ui-layout-store";
import { usageProviderNames, useProviderUsage, type UsageWindow } from "../../shared/api/provider-usage";
import { msg, t } from "../../shared/i18n/use-translate";
import { AgentIcon } from "../../shared/ui/agent-icon";
import { Hint } from "../../shared/ui/Hint";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../shared/ui/tooltip";
import { RefreshIcon } from "../../shared/ui/refresh-icon";
import { findUsageProvider, useUsageRefresh } from "./UsageRoster";
import { HeaderUsageStrip } from "./HeaderUsageStrip";
import { QuotaWindows } from "./QuotaWindows";
import { updatedAgo } from "./ProviderUsagePanel";
import {
  availableWindows,
  mostLimitedWindow,
  quotaGroups,
  quotaKey,
  quotaPercent,
  quotaPeriod,
} from "./usage-format";

const pinKey = (id: string) => "hk-quota-window:" + id;

function readPins(): Record<string, string | null> {
  try {
    return Object.fromEntries(Object.keys(usageProviderNames).map((id) => [id, localStorage.getItem(pinKey(id))]));
  } catch {
    return {};
  }
}

const usePins = create(readPins);

function pin(id: string, quota?: UsageWindow) {
  const key = quota ? quotaKey(quota) : null;
  usePins.setState({ [id]: key });
  try {
    if (key) localStorage.setItem(pinKey(id), key);
    else localStorage.removeItem(pinKey(id));
  } catch {}
}

function useWorkspaceQuotas() {
  const hidden = useSettingsStore((s) => s.settings.hiddenStatusSegments);
  const remaining = useSettingsStore((s) => s.settings.usageRemaining);
  const ids = Object.keys(usageProviderNames).filter((id) => !hidden?.includes(id));
  const reads = useProviderUsage(ids, false);
  const [now, setNow] = useState(Date.now);
  const pins = usePins();
  const rows = ids.flatMap((id, i) => {
    const data = reads[i].data;
    if (!data || data.signInRequired) return [];
    const windows = availableWindows(data.windows, now);
    if (!windows.length) return [];
    const choice = pins[id] ? windows.find((w) => quotaKey(w) === pins[id]) : undefined;
    const top = choice ?? mostLimitedWindow(windows);
    const period = quotaPeriod(top, true);
    return [
      {
        id,
        choice,
        windows,
        updatedAt: data.updatedAt,
        percent: quotaPercent(top, remaining),
        used: top.usedPercent,
        period: t("Short quota " + period, period),
        group:
          id === "antigravity"
            ? quotaGroups(windows).find((group) => group.windows.includes(top))?.label
            : top.label && windows.some((w) => w !== top && w.windowDurationMins === top.windowDurationMins)
              ? top.label
              : "",
      },
    ];
  });
  useEffect(() => {
    if (!rows.length) return;
    const tick = () => setNow(Date.now());
    const timer = window.setInterval(tick, 60000);
    window.addEventListener("focus", tick);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", tick);
    };
  }, [rows.length]);
  const { data: providers } = useProvidersQuery();
  const refreshIds = ids.filter((id) => rows.some((row) => row.id === id) || findUsageProvider(providers, id));
  return { refreshIds, rows, remaining, now };
}

function RefreshLimits({ ids, compact = false }: { ids: string[]; compact?: boolean }) {
  const { refresh, refreshing, canRefresh } = useUsageRefresh(ids);
  if (!canRefresh) return null;
  const label = msg("Refresh rate limits");
  return (
    <Hint label={label}>
      <button
        type="button"
        className={compact ? "workspace-usage-refresh" : "grid size-6 place-items-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"}
        aria-label={label}
        disabled={refreshing}
        aria-busy={refreshing}
        onClick={() => void refresh()}
      >
        <RefreshIcon busy={refreshing} size={compact ? 12 : 13} />
      </button>
    </Hint>
  );
}

export function WorkspaceUsage() {
  const mode = useWorkspaceStore((s) => s.statusBar);
  if (mode === "pinned") return null;
  return <UsageButton open={mode === "popup"} />;
}

function UsageButton({ open }: { open: boolean }) {
  const setMode = useWorkspaceStore((s) => s.setStatusBar);
  const active = useThreadsStore((s) => s.threadsById[s.activeThreadId]?.provider);
  const { refreshIds, rows, remaining } = useWorkspaceQuotas();
  const label = remaining ? msg("Remaining") : msg("Used");
  const summary = rows.map((row) => ({
    id: row.id,
    name: [usageProviderNames[row.id], row.group, row.period].filter(Boolean).join(" · "),
    value: row.percent + "%",
  }));
  return (
    <div className="workspace-limits">
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            className="workspace-usage"
            aria-label={msg("Limits and resources")}
            aria-description={rows.length ? [label, ...summary.map(({ name, value }) => name + " " + value)].join(" · ") : undefined}
            aria-controls="workspace-resources"
            aria-expanded={open}
            onClick={() => setMode(open ? "hidden" : "popup")}
          >
            <HeaderUsageStrip rows={rows} active={active} />
          </button>
        </TooltipTrigger>
        {!open && rows.length > 0 && (
          <TooltipContent side="bottom" sideOffset={4} className="max-w-80">
            <div className="font-medium">{label}</div>
            {summary.map(({ id, name, value }) => (
              <div key={id} className="flex justify-between gap-4">
                <span>{name}</span>
                <span className="tabular-nums">{value}</span>
              </div>
            ))}
          </TooltipContent>
        )}
      </Tooltip>
      <RefreshLimits ids={refreshIds} compact />
    </div>
  );
}

export function WorkspaceUsagePanel() {
  const { refreshIds, rows, remaining, now } = useWorkspaceQuotas();
  const updateSettings = useSettingsStore((s) => s.updateSettings);
  const [saving, setSaving] = useState(false);
  async function change(value: boolean) {
    if (value === remaining || saving) return;
    setSaving(true);
    try {
      await updateSettings({ usageRemaining: value });
    } catch (error) {
      useWorkspaceStore.getState().setToast(String(error));
    } finally {
      setSaving(false);
    }
  }
  return (
    <>
      <div className="resource-heading">
        <div className="flex items-center rounded-md bg-muted p-0.5" role="group" aria-label={msg("Switch quota display")}>
          {[true, false].map((value) => (
            <button
              type="button"
              key={String(value)}
              className="rounded px-2 py-1 text-muted-foreground hover:text-foreground aria-pressed:bg-background aria-pressed:text-foreground"
              disabled={saving}
              aria-pressed={remaining === value}
              onClick={() => void change(value)}
            >
              {value ? msg("Remaining") : msg("Used")}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          {!!rows.length && <span className="text-2xs font-normal text-muted-foreground">{msg("Resets in ")}</span>}
          <RefreshLimits ids={refreshIds} />
        </div>
      </div>
      <div className="scrollbar-sleek min-h-0 divide-y divide-border overflow-y-auto overscroll-none">
        {!rows.length && <div className="py-3 text-center text-muted-foreground">{msg("No usage data yet")}</div>}
        {rows.map(({ id, windows, updatedAt, choice }) => (
          <section key={id} aria-label={usageProviderNames[id]} className="pt-2 pb-1.5">
            <div className="mb-1 flex items-center gap-1.5 font-medium">
              <AgentIcon agent={id} />
              {usageProviderNames[id]}
              {!!updatedAt && (
                <span className="ml-auto text-2xs font-normal text-muted-foreground">
                  {updatedAgo(updatedAt, now)}
                </span>
              )}
            </div>
            <QuotaWindows
              id={id}
              windows={windows}
              remaining={remaining}
              header={{ choice, pin: (w) => pin(id, w) }}
              now={now}
              message=""
            />
          </section>
        ))}
      </div>
    </>
  );
}
