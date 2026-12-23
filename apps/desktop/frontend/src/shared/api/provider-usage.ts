import { useQueries, type QueryClient } from "@tanstack/react-query";
import { msg } from "../i18n/use-translate";
import { currentLanguage } from "../i18n/language";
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
export type UsageCredits = {
  unit: "credits" | "currency";
  currency?: string;
  unlimited?: boolean;
  balance?: number;
  spent?: number;
  limit?: number;
};
type UsageAccount = { id: string; name: string; provider: string; organization?: string };
export type UsageData = {
  credits?: UsageCredits;
  accountWindows?: Record<string, UsageWindow[] | null>;
  updatedAt?: number;
  nextPollAt?: number;
  windows: UsageWindow[] | null;
  account: string;
  plan?: string;
  signInRequired?: boolean;
  failure?: { message: string; code?: string };
  accounts: UsageAccount[] | null;
  resetCredits?: {
    availableCount: number;
    credits: { id: string; status: string; title: string; expiresAt: number }[] | null;
    nextExpiresAt?: number;
  };
  resetPending?: boolean;
};

const planNames: Record<string, string> = {
  prolite: "Pro Lite",
  promax: "Pro Max",
  ent26: "Enterprise",
  edu_plus: "Edu Plus",
  edu_pro: "Edu Pro",
};

export function planLabel(plan?: string) {
  const key = plan?.trim().toLowerCase();
  if (!key || key === "unknown") return "";
  if (planNames[key]) return planNames[key];
  if (key.startsWith("enterprise")) return "Enterprise";
  if (key.startsWith("self_serve_business")) return "Business";
  return key.split("_").map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(" ");
}

export function accountLabel(account: UsageAccount, accounts: UsageAccount[] | null) {
  const shared = accounts?.some((other) =>
    other.id !== account.id && other.provider === account.provider && other.name === account.name,
  );
  return shared && account.organization ? account.name + " · " + account.organization : account.name;
}

export function creditsLabel(credits?: UsageCredits) {
  if (!credits) return "";
  if (credits.unlimited) return msg("Unlimited credits");
  const amount = (value: number) =>
    credits.unit === "currency"
      ? new Intl.NumberFormat(currentLanguage(), { style: "currency", currency: credits.currency || "USD" }).format(value)
      : new Intl.NumberFormat(currentLanguage(), { maximumFractionDigits: 0 }).format(value);
  const parts: string[] = [];
  if (credits.spent !== undefined)
    parts.push(credits.limit !== undefined
      ? msg("Spent {{spent}} of {{limit}}", { spent: amount(credits.spent), limit: amount(credits.limit) })
      : msg("Spent {{spent}}, no limit set", { spent: amount(credits.spent) }));
  if (credits.balance !== undefined)
    parts.push(credits.unit === "currency"
      ? msg("Balance {{amount}}", { amount: amount(credits.balance) })
      : msg("Credits left: {{amount}}", { amount: amount(credits.balance) }));
  return parts.join(" · ");
}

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
  if (code === "usage_no_subscription") {
    return msg("No {{provider}} subscription sign-in was found. Usage limits are not reported for API keys and cloud providers.", {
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
