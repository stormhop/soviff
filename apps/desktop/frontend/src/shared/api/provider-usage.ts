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
  accounts: { id: string; name: string; provider: string }[] | null;
};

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
