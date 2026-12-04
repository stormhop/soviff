import { useEffect, useState } from "react";
import {
  useIsFetching,
  useQueries,
  useQueryClient,
} from "@tanstack/react-query";
import { Check, ChevronRight } from "lucide-react";
import { api } from "../../shared/api/client";
import {
  refreshProviderUsage,
  type UsageData,
  type UsageWindow,
} from "../../shared/api/provider-usage";
import {
  agentHealthQuery,
  useProvidersQuery,
} from "../../shared/api/query-client";
import { isAntigravity } from "../../entities/provider/model/types";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { useWorkspaceStore } from "../../entities/ui-layout/model/ui-layout-store";
import { openSettingsScreen } from "../../entities/workspace/model/workspace-actions";
import { AgentIcon } from "../../shared/ui/agent-icon";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
} from "../../shared/ui/dropdown-menu";
import { RefreshIcon, useRefresh } from "@/components/ui/refresh-icon";
import { SettingsSegmentedControl } from "../../pages/settings/ui/SettingsSegmentedControl";

import { UsageMeter } from "./UsageMeter";
import { UsageFooter } from "./UsageFooter";
import { ProviderUsagePanel, UsageDisplayToggle } from "./ProviderUsagePanel";
import { quotaPercent, resetTime } from "./usage-format";

const names: Record<string, string> = {
  codex: "Codex",
  antigravity: "Antigravity",
  claude: "Claude",
};
function windowLabel(w: UsageWindow) {
  return (
    w.label?.replace(/\s+(remaining|used)$/i, "") ||
    (w.windowDurationMins === 300
      ? "5 hours"
      : w.windowDurationMins === 10080
        ? "Weekly"
        : w.windowDurationMins + " min")
  );
}
export function UsageRoster() {
  const { settings, updateSettings } = useSettingsStore();
  const providers = useProvidersQuery();
  const client = useQueryClient();
  const installed = (id: string) =>
    providers.data?.find(
      (p) => p.ready && (id === "antigravity" ? isAntigravity(p) : p.id === id),
    );
  const ids = Object.keys(names).filter(
    (id) =>
      !settings.hiddenStatusSegments?.includes(id) &&
      (id !== "antigravity" || installed(id)),
  );
  const reads = useQueries({
    queries: ids.map((provider) => ({
      queryKey: ["status-usage", provider],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        api<UsageData>("usage/read", { provider }, signal),
    })),
  });
  const polls = useQueries({
    queries: ids.map((provider) => ({
      queryKey: ["usage-poll", provider],
      enabled:
        Boolean(installed(provider)) &&
        useSettingsStore.getState().loaded &&
        (provider !== "claude" || settings.pollClaudeUsage),
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        const data = await api<UsageData>(
          "usage/read",
          { provider, action: "poll" },
          signal,
        );
        client.setQueryData(["status-usage", provider], data);
        return true;
      },
      refetchInterval: provider === "codex" ? 300000 : 900000,
      staleTime: 300000,
      retry: false,
    })),
  });
  const rows = ids.flatMap((id, i) => {
    const data = reads[i].data;
    if (!data) return [];
    const windows = data.windows ?? [];
    if (
      !windows.length &&
      (!installed(id) ||
        (id === "claude" && !settings.pollClaudeUsage && !data.account))
    )
      return [];
    const top = windows.length
      ? windows.reduce((a, b) => (a.usedPercent >= b.usedPercent ? a : b))
      : null;
    const resets = windows
      .map((window) => window.resetsAt)
      .filter((time) => time > 0);
    const nextReset = resets.length ? Math.min(...resets) : 0;
    const message = polls[i].isFetching
      ? "Checking usage…"
      : polls[i].error
        ? String(polls[i].error.message)
        : "No usage data yet";
    return [{ id, data, windows, top, nextReset, message }];
  });
  const fetching = useIsFetching({
    predicate: ({ queryKey: [action, id] }) =>
      (action === "usage-refresh" || action === "usage-poll") &&
      ids.includes(String(id)),
  });
  const missingAntigravity = rows.some(
    (row) => row.id === "antigravity" && !row.top,
  )
    ? installed("antigravity")
    : undefined;
  useEffect(() => {
    if (!missingAntigravity) return;
    function recheck() {
      if (!missingAntigravity || document.hidden) return;
      void client
        .fetchQuery(agentHealthQuery(missingAntigravity))
        .then((health) => {
          if (health.ok) return refreshProviderUsage(client, "antigravity");
        })
        .catch(() => {});
    }
    window.addEventListener("focus", recheck);
    document.addEventListener("visibilitychange", recheck);
    return () => {
      window.removeEventListener("focus", recheck);
      document.removeEventListener("visibilitychange", recheck);
    };
  }, [client, missingAntigravity]);
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!open && !settings.usageDetailed) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 60000);
    return () => window.clearInterval(timer);
  }, [open, settings.usageDetailed]);
  function report(error: unknown) {
    useWorkspaceStore.getState().setToast(String(error));
  }
  const { refresh, refreshing } = useRefresh(async () => {
    const results = await Promise.allSettled(
      rows.map(({ id }) => refreshProviderUsage(client, id)),
    );
    for (const result of results)
      if (result.status === "rejected") report(result.reason);
  }, fetching > 0);
  function loadMissingWindows() {
    for (const { id, top } of rows) {
      if (
        !top &&
        !client.isFetching({ queryKey: ["usage-poll", id] }) &&
        (id !== "claude" || settings.pollClaudeUsage)
      )
        void refreshProviderUsage(client, id).catch(() => {});
    }
  }
  if (!rows.length) return null;
  const percent = (w: UsageWindow) => quotaPercent(w, settings.usageRemaining);
  const toggleDisplay = () =>
    void updateSettings({ usageRemaining: !settings.usageRemaining }).catch(
      report,
    );
  const detailed = settings.usageDetailed;
  const spinner = <RefreshIcon busy={refreshing} size={12} />;
  return (
    <>
      <DropdownMenu
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) loadMissingWindows();
        }}
        modal={false}
      >
        <UsageFooter
          rows={rows}
          detailed={detailed}
          remaining={settings.usageRemaining}
          now={now}
        />
        <DropdownMenuContent
          side="top"
          align="start"
          sideOffset={8}
          variant="picker"
          className="w-[440px] max-w-[calc(100vw-1rem)] border-border"
          aria-label="Usage"
        >
          <div className="flex items-center gap-1.5 pt-3 pr-[30px] pb-2 pl-3.5 text-muted-foreground">
            <strong className="text-[13px] font-semibold text-foreground">
              Usage
            </strong>
            <span className="text-[11px]">· all agents</span>
            <DropdownMenuItem
              aria-busy={refreshing}
              aria-label="Refresh rate limits"
              disabled={refreshing}
              className="size-5 justify-center p-0"
              onSelect={(e) => {
                e.preventDefault();
                void refresh();
              }}
            >
              {spinner}
            </DropdownMenuItem>
            <UsageDisplayToggle
              remaining={settings.usageRemaining}
              onToggle={toggleDisplay}
            />
          </div>
          <div className="px-3.5 pb-2.5 [&_[aria-checked=true]]:bg-secondary">
            <SettingsSegmentedControl
              ariaLabel="Usage footer detail"
              size="sm"
              equalWidth
              value={detailed ? "detailed" : "compact"}
              onChange={(v) => {
                if (v === "detailed") loadMissingWindows();
                void updateSettings({ usageDetailed: v === "detailed" });
              }}
              options={[
                { value: "detailed", label: "Detailed" },
                { value: "compact", label: "Compact" },
              ]}
            />
          </div>
          <div className="border-t border-border/70" />
          {[...rows]
            .sort(
              (a, b) => (b.top?.usedPercent ?? -1) - (a.top?.usedPercent ?? -1),
            )
            .map(({ id, windows, top, data, message, nextReset }) => (
              <DropdownMenuSub key={id}>
                <DropdownMenuSubTrigger
                  className="w-full rounded-lg px-3.5 py-2.5"
                  aria-label={names[id] + " usage"}
                >
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <div className="flex items-center gap-2.5">
                      <span className="grid size-5 place-items-center rounded-md border border-border/70 bg-muted/40">
                        <AgentIcon agent={id} className="size-3.5" />
                      </span>
                      <span className="text-[13px] font-medium">
                        {names[id]}
                        {(data.plan ||
                          data.accounts?.find((a) => a.id === data.account)
                            ?.name) && (
                          <span className="font-normal text-muted-foreground">
                            {" "}
                            ·{" "}
                            {data.plan
                              ? data.plan.charAt(0).toUpperCase() +
                                data.plan.slice(1)
                              : data.accounts?.find(
                                  (a) => a.id === data.account,
                                )?.name}
                          </span>
                        )}
                      </span>
                      <span className="ml-auto text-[11px] text-muted-foreground">
                        {top
                          ? resetTime(detailed ? nextReset : top.resetsAt, now)
                          : !detailed && message}
                      </span>
                      {top && !detailed && (
                        <>
                          <UsageMeter value={percent(top)} />
                          <span className="w-9 text-right text-xs font-medium tabular-nums">
                            {percent(top)}%
                          </span>
                        </>
                      )}
                    </div>
                    {detailed && (
                      <div
                        role="group"
                        aria-label={names[id] + " quota windows"}
                        className="grid gap-1.5 pl-[30px] text-[11px]"
                      >
                        {windows.length ? (
                          windows.map((w, i) => (
                            <div key={i} className="flex items-center gap-2">
                              <span className="min-w-0 flex-1 text-muted-foreground">
                                {windowLabel(w)}
                              </span>
                              <UsageMeter value={percent(w)} />
                              <span className="w-8 text-right tabular-nums">
                                {percent(w)}%
                              </span>
                            </div>
                          ))
                        ) : (
                          <span className="text-muted-foreground">
                            {fetching ? "Checking usage…" : message}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </DropdownMenuSubTrigger>
                <ProviderUsagePanel
                  id={id}
                  name={names[id]}
                  data={data}
                  message={message}
                  now={now}
                  remaining={settings.usageRemaining}
                  onToggle={toggleDisplay}
                  onDisable={() =>
                    void updateSettings({
                      hiddenStatusSegments: [
                        ...(settings.hiddenStatusSegments ?? []),
                        id,
                      ],
                    }).catch(report)
                  }
                >
                  {!top && (
                    <DropdownMenuItem
                      onSelect={() =>
                        openSettingsScreen("agents", installed(id)?.id)
                      }
                    >
                      Open agent settings…
                    </DropdownMenuItem>
                  )}
                  {data.accounts?.some((a) => a.provider === id) &&
                    [
                      { id: "", name: "System default" },
                      ...data.accounts.filter((a) => a.provider === id),
                    ].map((a) => (
                      <DropdownMenuItem
                        key={a.id}
                        onSelect={() =>
                          void api("accounts/manage", {
                            provider: id,
                            action: "select",
                            id: a.id,
                          })
                            .then(async (catalog) => {
                              client.setQueryData(
                                ["provider-accounts"],
                                catalog,
                              );
                              await client.invalidateQueries({
                                queryKey: ["status-usage", id],
                              });
                              await refreshProviderUsage(client, id);
                            })
                            .catch(report)
                        }
                      >
                        {a.name}
                        {a.id === data.account && (
                          <Check className="ml-auto size-3" />
                        )}
                      </DropdownMenuItem>
                    ))}
                  <DropdownMenuItem
                    onSelect={() => openSettingsScreen("accounts")}
                  >
                    Manage Accounts…
                  </DropdownMenuItem>
                </ProviderUsagePanel>
              </DropdownMenuSub>
            ))}
          <div className="border-t border-border/70" />
          <DropdownMenuItem
            className="justify-between rounded-none px-3.5 py-[8.5px] text-[13px]"
            onSelect={() => openSettingsScreen("stats")}
          >
            Usage details &amp; history
            <ChevronRight className="size-3.5" />
          </DropdownMenuItem>
          <DropdownMenuItem
            className="justify-between rounded-none px-3.5 py-[8.5px] text-[13px]"
            onSelect={() => openSettingsScreen("accounts")}
          >
            Manage Accounts…
            <ChevronRight className="size-3.5" />
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <button
        aria-label="Refresh usage"
        aria-busy={refreshing}
        disabled={refreshing}
        onClick={() => void refresh()}
      >
        {spinner}
      </button>
    </>
  );
}
