import { useQueries, type QueryClient } from "@tanstack/react-query";
import { msg } from "../i18n/use-translate";
import { api } from "./client";

export const usageProviderNames: Record<string, string> = {
  codex: "Codex",
  claude: "Claude",
  antigravity: "Antigravity",
};

export type UsageWindow = {
  label?: string;
  group?: string;
  windowName?: string;
  usedPercent: number;
  resetsAt: number;
  windowDurationMins: number;
};
export type UsageData = {
  accountWindows?: Record<string, UsageWindow[] | null>;
  updatedAt?: number;
  nextPollAt?: number;
  windows: UsageWindow[] | null;
  account: string;
  plan?: string;
  signInRequired?: boolean;
  failure?: { message: string; code?: string };
  accounts: { id: string; name: string; provider: string }[] | null;
  resetCredits?: {
    availableCount: number;
    credits: { id: string; status: string; title: string; expiresAt: number }[] | null;
    nextExpiresAt?: number;
  };
  resetPending?: boolean;
};

export function useProviderUsage(ids: string[], enabled = true) {
  return useQueries({
    queries: ids.map((provider) => ({
      queryKey: ["status-usage", provider],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        api<UsageData>("usage/read", { provider }, signal),
      enabled,
    })),
  });
}

export async function redeemCodexUsageReset(
  client: QueryClient,
  account: string,
  availableCount: number,
  creditId?: string,
  retry = false,
  nextExpiresAt = 0,
) {
  try {
    return await api<{
      outcome: "reset" | "alreadyRedeemed" | "nothingToReset" | "noCredit" | "offerChanged";
      refreshed: boolean;
    }>("usage/reset", {
      provider: "codex",
      usageReset: { account, availableCount, creditId, retry, nextExpiresAt, idempotencyKey: crypto.randomUUID() },
    });
  } finally {
    await client.invalidateQueries({ queryKey: ["status-usage", "codex"], exact: true });
  }
}

export function formatUsageRefreshError(provider: string, error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  const message = (error as { message?: string } | null)?.message ?? String(error);
  if (code === "usage_timeout" || /context deadline exceeded/i.test(message)) {
    return msg("{{provider}} did not respond in time. Try refreshing again.", {
      provider: usageProviderNames[provider] ?? provider,
    });
  }
  if (code === "usage_agent_reported") {
    return msg("{{provider}} usage is unavailable. The agent reported: {{detail}}", {
      provider: usageProviderNames[provider] ?? provider,
      detail: message,
    });
  }
  return message;
}

export function refreshProviderUsage(client: QueryClient, provider: string) {
  return client.fetchQuery({
    queryKey: ["usage-refresh", provider],
    staleTime: 0,
    retry: false,
    queryFn: async ({ signal }) => {
      const data = await api<UsageData>("usage/read", { provider, action: "refresh" }, signal);
      client.setQueryData(["status-usage", provider], data);
      return data;
    },
  });
}
