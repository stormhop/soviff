import type { QueryClient } from "@tanstack/react-query";
import { api } from "./client";

export type UsageWindow = {
  label?: string;
  group?: string;
  windowName?: string;
  usedPercent: number;
  resetsAt: number;
  windowDurationMins: number;
};
export type UsageData = {
  updatedAt?: number;
  windows: UsageWindow[] | null;
  account: string;
  plan?: string;
  signInRequired?: boolean;
  accounts: { id: string; name: string; provider: string }[] | null;
  resetCredits?: {
    availableCount: number;
    credits: { id: string; status: string; title: string; expiresAt: number }[] | null;
    nextExpiresAt?: number;
  };
  resetPending?: boolean;
};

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
