import { api } from "./client";

export type UsageTotals = {
  input: number;
  cached: number;
  output: number;
  turns: number;
  unpriced: number;
  cost: number;
  inputCost: number;
  cachedCost: number;
  outputCost: number;
  savings: number;
};
export type UsageBucket = UsageTotals & {
  period: string;
  provider: string;
  model: string;
  project: string;
};
export type UsageSession = UsageTotals & {
  id: string;
  title: string;
  workspace: string;
  provider: string;
  models: string[];
};
export type UsageWindow = {
  label?: string;
  usedPercent: number;
  windowDurationMins: number;
  resetsAt: number;
  observed?: string;
};
export type Stats = {
  periods: string[];
  chats: number;
  providerChats: Record<string, number>;
  buckets: UsageBucket[];
  sessions: UsageSession[];
  pricesUpdating: boolean;
  account?: string;
  windows?: UsageWindow[];
  history?: UsageWindow[];
};
export const readStats = (
  days: number,
  provider: string,
  signal: AbortSignal,
) => api<Stats>("stats/read", { days, provider }, signal);
export const saveUsageCard = (content: string) =>
  api<"saved" | "cancelled" | "download">("stats/save-image", { content });
