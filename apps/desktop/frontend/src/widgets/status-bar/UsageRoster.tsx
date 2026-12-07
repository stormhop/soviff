import { msg } from "../../shared/i18n/use-translate";
import { useEffect, useRef, useState } from "react";
import {
  useIsFetching,
  useQueries,
  useQueryClient,
} from "@tanstack/react-query";
import { Check, ChevronRight, Loader2 } from "lucide-react";
import { api } from "../../shared/api/client";
import { useRouterStore } from "../../shared/router/hash-router";
import {
  refreshProviderUsage,
  type UsageData,
  type UsageWindow,
} from "../../shared/api/provider-usage";
import { agentHealthQuery } from "../../shared/api/query-client";
import { isAntigravity, type Provider } from "../../entities/provider/model/types";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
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
import { ProviderUsagePanel, UsageDisplayToggle } from "./ProviderUsagePanel";
import { quotaPercent, resetTime } from "./usage-format";

export const usageProviderNames: Record<string, string> = {
  codex: "Codex",
  antigravity: "Antigravity",
  claude: "Claude",
};

export function findUsageProvider(providers: Provider[] | undefined, id: string) {
  return providers?.find((provider) =>
    id === "antigravity" ? isAntigravity(provider) : provider.kind === id,
  );
}

function windowLabel(w: UsageWindow) {
  return (
    w.label?.replace(/\s+(remaining|used)$/i, "") ||
    (w.windowDurationMins === 300
      ? msg("5 hours")
      : w.windowDurationMins === 10080
        ? msg("Weekly")
        : w.windowDurationMins === 43200
          ? msg("Monthly")
          : w.windowDurationMins + msg(" min"))
  );
}
export function UsageRoster({ providers }: { providers: Provider[] | undefined }) {
  const { settings, updateSettings } = useSettingsStore();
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
      ? msg("Checking usage…")
      : data.signInRequired
        ? msg("Sign in required")
        : polls[i].error
          ? String(polls[i].error.message)
          : msg("No usage data yet");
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
  const navigating = useRef(false);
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
  const codexReset = useCodexUsageReset(
    rows.find(({ id }) => id === "codex")?.data,
    now,
    (message) => useWorkspaceStore.getState().setToast(message),
  );
  const resetExpiry = resetTime(codexReset.nextExpiresAt, now, true);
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
          <Button size="xs" variant="outline" disabled={codexReset.busy}>
            {codexReset.busy && <Loader2 className="size-3.5 animate-spin" />}
            {codexReset.busy ? msg("Using reset…") : codexReset.label}
          </Button>
        </DropdownMenuItem>
      )}
    </div>
  );
  const { refresh, refreshing } = useRefresh(async () => {
    const results = await Promise.allSettled(
      rows
        .filter(({ id }) => id !== "claude" || settings.pollClaudeUsage)
        .map(({ id }) => refreshProviderUsage(client, id)),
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
  function openSettings(section: "accounts" | "agents" | "stats", target?: string) {
    navigating.current = true;
    useRouterStore.getState().navigate({ screen: "settings", settingsSection: section, target });
  }
  const hasRows = rows.length > 0;
  if (!hasRows && !hiddenProviders.length) return null;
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
        />
        <DropdownMenuContent
          side="top"
          align="start"
          sideOffset={8}
          variant="picker"
          className="w-[440px] max-w-[calc(100vw-1rem)] border-border"
          aria-label={msg("Usage")}
          onCloseAutoFocus={(event) => {
            if (navigating.current) event.preventDefault();
          }}
        >
          <div className="flex items-center gap-1.5 pt-3 pr-[30px] pb-2 pl-3.5 text-muted-foreground">
            <strong className="text-[13px] font-semibold text-foreground">{msg("Usage")}</strong>
            {hasRows && (
              <>
                <span className="text-[11px]">{msg("· all agents")}</span>
                <DropdownMenuItem
                  aria-busy={refreshing}
                  aria-label={msg("Refresh rate limits")}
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
              </>
            )}
          </div>
          {hasRows && (
            <div className="px-3.5 pb-2.5 [&_[aria-checked=true]]:bg-secondary">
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
                  { value: "detailed", label: msg("Detailed") },
                  { value: "compact", label: msg("Compact") },
                ]}
              />
            </div>
          )}
          <div className="border-t border-border/70" />
          {[...rows]
            .sort(
              (a, b) => (b.top?.usedPercent ?? -1) - (a.top?.usedPercent ?? -1),
            )
            .map(({ id, windows, top, data, message, nextReset }) => (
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
                      <span className="text-[13px] font-medium">
                        {usageProviderNames[id]}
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
                        aria-label={usageProviderNames[id] + msg(" quota windows")}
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
                            {fetching ? msg("Checking usage…") : message}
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
                  {!top && (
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
                        {a.name}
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
              className="gap-2.5 px-3.5 py-2.5 text-[13px]"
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
            className="justify-between rounded-none px-3.5 py-[8.5px] text-[13px]"
            onSelect={() => openSettings("stats")}
          >{msg("Usage details & history")}<ChevronRight className="size-3.5" />
          </DropdownMenuItem>
          <DropdownMenuItem
            className="justify-between rounded-none px-3.5 py-[8.5px] text-[13px]"
            onSelect={() => openSettings("accounts")}
          >{msg("Manage Accounts…")}<ChevronRight className="size-3.5" />
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {hasRows && (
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
