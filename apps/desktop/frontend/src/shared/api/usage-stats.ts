import { api } from "./client";

export type Cost = {
  turns: number;
  reported: number;
  inferred: number;
  reportedTurns: number;
  inferredTurns: number;
};
export type UsageBucket = Cost & {
  day: string;
  provider: string;
  model: string;
  project: string;
  tokens: number;
};
export type UsageSession = Cost & {
  id: string;
  title: string;
  workspace: string;
  workspaceId: string;
  model: string;
  tokens: number;
};
export type UsageWindow = {
  label?: string;
  usedPercent: number;
  windowDurationMins: number;
  resetsAt: number;
  observed?: string;
};
export type Stats = {
  start: string;
  chats: number;
  daily: UsageBucket[];
  sessions: UsageSession[];
  account?: string;
  windows?: UsageWindow[] | null;
  history?: UsageWindow[];
};
export const readStats = (
  days: number,
  provider: string,
  signal: AbortSignal,
) => api<Stats>("stats/read", { days, provider }, signal);
export const saveUsageCard = (content: string) =>
  api<"saved" | "cancelled" | "download">("stats/save-image", { content });
