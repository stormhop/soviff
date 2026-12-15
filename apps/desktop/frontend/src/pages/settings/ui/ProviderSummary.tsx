import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import {
  agentKind,
  providerDisplayName,
  type Provider,
} from "../../../entities/provider/model/types";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { api } from "../../../shared/api/client";
import type { UsageData } from "../../../shared/api/provider-usage";
import { useAgentHealth } from "../../../shared/api/query-client";
import { msg } from "../../../shared/i18n/use-translate";
import { useRouterStore } from "../../../shared/router/hash-router";
import { AgentIcon } from "../../../shared/ui/agent-icon";
import { UsageMeter } from "../../../widgets/status-bar/UsageMeter";
import {
  availableWindows,
  quotaPercent,
  quotaPeriodLabel,
} from "../../../widgets/status-bar/usage-format";

export function ProviderSummary({ provider }: { provider: Provider }) {
  const id = agentKind(provider);
  const supported = ["codex", "claude", "antigravity"].includes(id);
  const disabled = useSettingsStore((s) =>
    s.settings.disabledAgents?.includes(provider.id),
  );
  const remaining = useSettingsStore((s) => s.settings.usageRemaining);
  const health = useAgentHealth(provider, false);
  const { data } = useQuery({
    queryKey: ["status-usage", id],
    queryFn: ({ signal }) =>
      api<UsageData>("usage/read", { provider: id }, signal),
    enabled: supported && provider.ready,
  });
  const account = data?.accounts?.find(
    (a) => a.id === data.account && a.provider === id,
  );
  const signIn = health.data?.signInRequired ?? data?.signInRequired;
  const quota = availableWindows(data?.windows ?? null, Date.now())[0];
  const status = disabled
    ? "Disabled"
    : !provider.ready
      ? "Not installed"
      : signIn
        ? "Sign in"
        : health.data?.ok || quota
          ? "Ready"
          : "Installed";
  const name = providerDisplayName(provider.name);
  return (
    <button
      className="provider-summary"
      type="button"
      aria-label={name}
      onClick={() =>
        useRouterStore
          .getState()
          .navigate({
            screen: "settings",
            settingsSection: "agents",
            providerId: provider.id,
          })
      }
    >
      <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-border bg-card">
        <AgentIcon agent={provider.id} className="size-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{name}</span>
        <span className="block truncate text-xs text-muted-foreground">
          {provider.ready
            ? account?.name ||
              data?.plan ||
              (supported ? msg("System default") : provider.binary)
            : provider.binary}
        </span>
      </span>
      {quota && provider.ready && !disabled && !signIn && (
        <span className="provider-meter flex items-center gap-2 text-xs tabular-nums text-muted-foreground">
          <UsageMeter
            value={quotaPercent(quota, remaining)}
            usedPercent={quota.usedPercent}
            className="h-1 w-16"
          />
          {quotaPercent(quota, remaining)}
          {remaining ? msg("% remaining") : msg("% used")} ·{" "}
          {quotaPeriodLabel(quota, true)}
        </span>
      )}
      <span className="flex min-w-20 items-center gap-2 text-xs">
        <span
          className={
            "size-1.5 rounded-full " +
            (disabled || !provider.ready
              ? "bg-muted-foreground"
              : signIn
                ? "bg-status-warning"
                : "bg-primary")
          }
        />
        {msg(status)}
      </span>
      <ChevronRight className="size-4 text-muted-foreground" />
    </button>
  );
}
