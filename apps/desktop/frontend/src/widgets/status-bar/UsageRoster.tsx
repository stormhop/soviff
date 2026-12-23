import { msg } from "../../shared/i18n/use-translate";
import { useEffect, useRef, useState } from "react";
import {
  queryOptions,
  useIsFetching,
  useQueries,
  useQueryClient,
} from "@tanstack/react-query";
import { BarChart3, Check, ChevronRight, Loader2, SlidersHorizontal, TriangleAlert, Users } from "lucide-react";
import { api } from "../../shared/api/client";
import { useRouterStore } from "../../shared/router/hash-router";
import {
  accountLabel,
  creditsLabel,
  formatUsageRefreshError,
  planLabel,
  refreshProviderUsage,
  usageProviderNames,
  useProviderUsage,
  type UsageData,
  type UsageWindow,
} from "../../shared/api/provider-usage";
import { agentHealthQuery } from "../../shared/api/query-client";
import { isAntigravity, type Provider } from "../../entities/provider/model/types";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { useThreadsStore } from "../../entities/session/model/threads-store";
import { useWorkspaceStore } from "../../entities/ui-layout/model/ui-layout-store";
import { AgentIcon } from "../../shared/ui/agent-icon";
import { Button } from "../../shared/ui/button";
import { useCodexUsageReset } from "../../shared/api/use-codex-usage-reset";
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
import { getPinnedQuotaWindow, useQuotaWindowPins } from "./quota-window-pins";
import { ProviderUsagePanel, UsageDisplayToggle } from "./ProviderUsagePanel";
import { availableWindows, localizeQuotaLabel, mostLimitedWindow, quotaPercent, resetTime } from "./usage-format";

export function findUsageProvider(providers: Provider[] | undefined, id: string) {
  return providers?.find((provider) =>
    id === "antigravity" ? isAntigravity(provider) : provider.kind === id,
  );
}

function windowLabel(w: UsageWindow) {
  const label = (
    w.label?.replace(/\s+(remaining|used)$/i, "") ||
    (w.windowDurationMins === 300
      ? msg("5 hours")
      : w.windowDurationMins === 10080
        ? msg("Weekly")
        : w.windowDurationMins === 43200
          ? msg("Monthly")
          : w.windowDurationMins + msg(" min"))
  );
  return localizeQuotaLabel(label);
}
export function useUsageRefresh(ids: string[]) {
  const client = useQueryClient();
  const pollClaude = useSettingsStore((s) => s.settings.pollClaudeUsage);
  const targets = ids.filter((id) => id !== "claude" || pollClaude);
  const fetching = useIsFetching({
    predicate: ({ queryKey: [action, id] }) =>
      action === "usage-refresh" &&
      targets.includes(String(id)),
  });
  const state = useRefresh(async () => {
    const results = await Promise.allSettled(
      targets.map((id) => refreshProviderUsage(client, id)),
    );
    if (results.some((result) => result.status === "rejected"))
      await client.invalidateQueries({ queryKey: ["status-usage"] });
  }, fetching > 0);
  return { ...state, canRefresh: targets.length > 0 };
}

export function UsageRoster({ providers }: { providers: Provider[] | undefined }) {
  const { settings, updateSettings } = useSettingsStore();
  const activeProvider = useThreadsStore((state) => state.threadsById[state.activeThreadId]?.provider);
  const pinnedWindows = useQuotaWindowPins();
  const client = useQueryClient();
  const installed = (id: string) => findUsageProvider(providers, id);
  const hiddenProviders = Object.entries(usageProviderNames).filter(
    ([id]) => settings.hiddenStatusSegments?.includes(id) && installed(id),
  );
  const ids = Object.keys(usageProviderNames).filter(
    (id) =>
      !settings.hiddenStatusSegments?.includes(id) &&
      (id !== "antigravity" || installed(id)),
  );
  const reads = useProviderUsage(ids);
  const polls = useQueries({
    queries: ids.map((provider) => queryOptions({
      queryKey: ["usage-poll", provider],
      enabled:
        Boolean(installed(provider)) &&
        useSettingsStore.getState().loaded &&
        (provider !== "claude" || settings.pollClaudeUsage),
      queryFn: async ({ signal }) => {
        const data = await api<UsageData>(
          "usage/read",
          { provider, action: "poll" },
          signal,
        );
        client.setQueryData(["status-usage", provider], data);
        if (data.nextPollAt) return Math.max(1000, data.nextPollAt - Date.now());
        return provider === "codex" ? 300_000 : 900_000;
      },
      refetchInterval: ({ state }) => state.status === "error" ? 30_000 : state.data ?? false,
      refetchIntervalInBackground: true,
      refetchOnWindowFocus: true,
      staleTime: 300_000,
      retry: false,
    })),
  });
  useEffect(() => {
    const refresh = () => {
      if (!document.hidden)
        void client.refetchQueries({ queryKey: ["usage-poll"], type: "active", stale: true }, { cancelRefetch: false });
    };
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [client]);
  const [now, setNow] = useState(Date.now);
  const rows = ids.flatMap((id, i) => {
    const data = reads[i].data;
    if (!data) return [];
    const windows = data.windows ?? [];
    const current = availableWindows(windows, now);
    if (
      !windows.length &&
      (!installed(id) ||
        (id === "claude" && !settings.pollClaudeUsage && !data.account))
    )
      return [];
    const choice = getPinnedQuotaWindow(current, pinnedWindows[id]);
    const top = current.length ? choice ?? mostLimitedWindow(current) : null;
    const resets = windows
      .map((window) => window.resetsAt)
      .filter((time) => time > 0);
    const nextReset = resets.length ? Math.min(...resets) : 0;
    const problem = data.failure ?? (data.updatedAt ? undefined : polls[i].error);
    const failure = problem && !data.signInRequired ? formatUsageRefreshError(id, problem) : "";
    const message = polls[i].isFetching
      ? msg("Checking usage…")
      : data.signInRequired
        ? msg("Sign in required")
        : failure
          ? msg("Could not update")
          : data.updatedAt
            ? creditsLabel(data.credits) || msg("No usage limits reported")
            : msg("No usage data yet");
    return [{ id, data, windows, top, choice, nextReset, message, failure }];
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
  const navigating = useRef(false);
  useEffect(() => {
    if (!rows.length) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 60000);
    return () => window.clearInterval(timer);
  }, [open, rows.length]);
  function report(error: unknown) {
    useWorkspaceStore
      .getState()
      .setToast(error instanceof Error ? error.message : String(error));
  }
  const codexReset = useCodexUsageReset(
    rows.find(({ id }) => id === "codex")?.data,
    now,
    (message) => useWorkspaceStore.getState().setToast(message),
  );
  const resetExpiry = resetTime(codexReset.nextExpiresAt, now, true);
  const resetButton = (
    <Button size="xs" variant="outline" disabled={codexReset.busy}>
      {codexReset.busy && <Loader2 className="size-3.5 animate-spin" />}
      {codexReset.busy ? msg("Using reset…") : codexReset.retry ? codexReset.label : msg("Apply reset")}
    </Button>
  );
  const resetFooter = (codexReset.count !== undefined || codexReset.retry) && (
    <div className="flex items-center justify-between gap-2">
      <div className="min-w-0 text-muted-foreground">
        {codexReset.count !== undefined && (
          <div>{msg("{{count}} rate-limit resets available", {
            count: codexReset.count,
            defaultValue_one: "{{count}} rate-limit reset available",
          })}</div>
        )}
        {codexReset.retry ? (
          <div>{msg("Previous result is unknown")}</div>
        ) : resetExpiry && (
          <div>
            {resetExpiry === "now"
              ? msg("Reset expires now")
              : (codexReset.count ?? 0) > 1
                ? msg("Next reset expires in {{duration}}", { duration: resetExpiry })
                : msg("Reset expires in {{duration}}", { duration: resetExpiry })}
          </div>
        )}
      </div>
      {codexReset.available && (
        <DropdownMenuItem
          asChild
          variant="account-row-action"
          disabled={codexReset.busy}
          onSelect={(event) => {
            if (codexReset.retry || useSettingsStore.getState().settings.skipCodexResetConfirmation) {
              event.preventDefault();
            } else {
              navigating.current = true;
            }
            void codexReset.run();
          }}
        >
          {resetButton}
        </DropdownMenuItem>
      )}
    </div>
  );
  const { refresh, refreshing, canRefresh } = useUsageRefresh(rows.map(({ id }) => id));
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
  function openSettings(section: "accounts" | "agents" | "stats" | "appearance", target?: string) {
    navigating.current = true;
    useRouterStore.getState().navigate({ screen: "settings", settingsSection: section, target });
  }
  const hasRows = rows.length > 0;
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
          if (next) {
            navigating.current = false;
            loadMissingWindows();
          }
        }}
        modal={false}
      >
        <UsageFooter
          rows={rows}
          detailed={detailed}
          remaining={settings.usageRemaining}
          now={now}
          active={activeProvider}
          selected={settings.headerProviders}
        />
        <DropdownMenuContent
          side="top"
          align="start"
          sideOffset={8}
          variant="picker"
          className="usage-menu w-[396px] [--menu-max-width:396px] border-border"
          aria-label={msg("Usage")}
          onCloseAutoFocus={(event) => {
            if (navigating.current) event.preventDefault();
          }}
        >
          <div className="flex items-center gap-1.5 pt-2.5 pr-2 pb-2 pl-3.5 text-muted-foreground">
            <strong className="text-ui font-semibold text-foreground">{msg("Usage limits")}</strong>
            {hasRows && (
              <>
                <DropdownMenuItem
                  aria-busy={refreshing}
                  aria-label={msg("Refresh rate limits")}
                  disabled={refreshing || !canRefresh}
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
              </>
            )}
          </div>
          {hasRows && (
            <div className="px-3 pb-2.5">
              <SettingsSegmentedControl
                ariaLabel={msg("Usage footer detail")}
                size="sm"
                equalWidth
                value={detailed ? "detailed" : "compact"}
                onChange={(v) => {
                  if (v === "detailed") loadMissingWindows();
                  void updateSettings({ usageDetailed: v === "detailed" });
                }}
                options={[
                  { value: "compact", label: msg("Compact") },
                  { value: "detailed", label: msg("Detailed") },
                ]}
              />
            </div>
          )}
          <div className="border-t border-border/70" />
          {[...rows]
            .sort(
              (a, b) => (b.top?.usedPercent ?? -1) - (a.top?.usedPercent ?? -1),
            )
            .map(({ id, windows, top, data, message, failure, nextReset }) => (
              <DropdownMenuSub key={id}>
                <DropdownMenuSubTrigger
                  className="w-full rounded-lg px-3.5 py-2.5"
                  aria-label={usageProviderNames[id] + msg(" usage")}
                >
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <div className="flex items-center gap-2.5">
                      <span className="grid size-5 place-items-center rounded-md border border-border/70 bg-muted/40">
                        <AgentIcon agent={id} className="size-3.5" />
                      </span>
                      <span className="min-w-0 truncate text-ui font-medium">
                        {usageProviderNames[id]}
                        {(data.plan ||
                          data.accounts?.find((a) => a.id === data.account)
                            ?.name) && (
                          <span className="font-normal text-muted-foreground">
                            {" "}
                            ·{" "}
                            {data.plan
                              ? planLabel(data.plan)
                              : data.accounts?.find(
                                  (a) => a.id === data.account,
                                )?.name}
                          </span>
                        )}
                      </span>
                      {failure && <TriangleAlert aria-label={msg("Could not update")} className="size-3.5 shrink-0 text-status-warning-text" />}
                      <span className="ml-auto shrink-0 text-2xs text-muted-foreground">
                        {top
                          ? msg(resetTime(detailed ? nextReset : top.resetsAt, now, true))
                          : !detailed && message}
                      </span>
                      {top && !detailed && (
                        <>
                          <UsageMeter value={percent(top)} usedPercent={top.usedPercent} className="h-1 w-16" />
                          <span className="w-9 text-right text-xs font-medium tabular-nums">
                            {percent(top)}%
                          </span>
                        </>
                      )}
                    </div>
                    {detailed && (
                      <div
                        role="group"
                        aria-label={usageProviderNames[id] + msg(" quota windows")}
                        className="grid gap-1.5 pl-[30px] text-2xs"
                      >
                        {windows.length ? (
                          windows.map((w, i) => (
                            <div key={i} className="flex items-center gap-2">
                              <span className="min-w-0 flex-1 text-muted-foreground">
                                {windowLabel(w)}
                              </span>
                              <UsageMeter value={percent(w)} usedPercent={w.usedPercent} className="h-1 w-16" />
                              <span className="w-8 text-right tabular-nums">
                                {percent(w)}%
                              </span>
                            </div>
                          ))
                        ) : (
                          <span className="text-muted-foreground">
                            {refreshing ? msg("Checking usage…") : message}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </DropdownMenuSubTrigger>
                <ProviderUsagePanel
                  id={id}
                  name={usageProviderNames[id]}
                  data={data}
                  message={message}
                  failure={failure}
                  now={now}
                  remaining={settings.usageRemaining}
                  onToggle={toggleDisplay}
                  quotaFooter={id === "codex" ? resetFooter : undefined}
                  onDisable={() =>
                    void updateSettings({
                      hiddenStatusSegments: [
                        ...(settings.hiddenStatusSegments ?? []),
                        id,
                      ],
                    }).catch(report)
                  }
                >
                  {!top && (failure || data.signInRequired || !data.updatedAt) && (
                    <DropdownMenuItem
                      onSelect={() =>
                        data.signInRequired
                          ? openSettings("accounts", id)
                          : openSettings("agents", installed(id)?.id)
                      }
                    >
                      {data.signInRequired ? msg("Sign in") : msg("Open agent settings…")}
                    </DropdownMenuItem>
                  )}
                  {data.accounts?.some((a) => a.provider === id) &&
                    [
                      { id: "", name: msg("System default") },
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
                              if (id !== "claude" || settings.pollClaudeUsage)
                                await refreshProviderUsage(client, id);
                            })
                            .catch(report)
                        }
                      >
                        {accountLabel({ ...a, provider: id }, data.accounts)}
                        {a.id === data.account && (
                          <Check className="ml-auto size-3" />
                        )}
                      </DropdownMenuItem>
                    ))}
                  <DropdownMenuItem
                    onSelect={() => openSettings("accounts", id)}
                  >
                    {msg("Manage Accounts…")}
                  </DropdownMenuItem>
                </ProviderUsagePanel>
              </DropdownMenuSub>
            ))}
          {hiddenProviders.map(([id, name]) => (
            <DropdownMenuItem
              key={id}
              className="gap-2.5 px-3.5 py-2.5 text-ui"
              onSelect={() => {
                const hidden =
                  useSettingsStore.getState().settings.hiddenStatusSegments ?? [];
                void updateSettings({
                  hiddenStatusSegments: hidden.filter((item) => item !== id),
                });
              }}
            >
              <AgentIcon agent={id} className="size-3.5" />{msg("Enable ")}{name}{msg(" usage")}</DropdownMenuItem>
          ))}
          <div className="border-t border-border/70" />
          <DropdownMenuItem
            className="px-3.5 py-2 text-ui"
            onSelect={() => openSettings("stats")}
          ><BarChart3/>{msg("Usage details & history")}<ChevronRight className="ml-auto size-3.5" />
          </DropdownMenuItem>
          <DropdownMenuItem
            className="px-3.5 py-2 text-ui"
            onSelect={() => openSettings("accounts")}
          ><Users/>{msg("Manage Accounts…")}<ChevronRight className="ml-auto size-3.5" />
          </DropdownMenuItem>
          <DropdownMenuItem className="px-3.5 py-2 text-ui" onSelect={() => openSettings("appearance", "status-bar")}>
            <SlidersHorizontal/>{msg("Status bar settings")}<ChevronRight className="ml-auto size-3.5"/>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {canRefresh && (
        <button
          aria-label={msg("Refresh usage")}
          aria-busy={refreshing}
          disabled={refreshing}
          onClick={() => void refresh()}
        >
          {spinner}
        </button>
      )}
    </>
  );
}
