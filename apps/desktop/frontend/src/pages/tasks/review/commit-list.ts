import { ciGroup } from "../gitlab/filters";
import type { Pipeline } from "../gitlab/pipelines";

export type Commit = { login?: string; avatarUrl?: string; sha: string; author: string; message: string; date: string; url: string };

export function commitStatus(runs: readonly Pick<Pipeline, "sha" | "status" | "name">[], sha: string) {
  const latest = new Map<string, string>();
  for (const run of runs) if (run.sha === sha && !latest.has(run.name ?? "")) latest.set(run.name ?? "", run.status);
  const statuses = [...latest.values()];
  return statuses.find((status) => ciGroup(status) === "failed") ?? statuses.find((status) => ciGroup(status) === "running") ?? statuses[0];
}
