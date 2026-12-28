import type { ReviewRequest } from "../ReviewInbox";
import { ciGroup } from "./filters";

export type PipelineRequest = ReviewRequest & {
  spaceId: string;
  projectId: string;
};

export type Pipeline = {
  id: number;
  name?: string;
  sha: string;
  ref: string;
  status: string;
  webUrl: string;
  createdAt: string;
  updatedAt?: string;
  duration?: number;
  source?: string;
  username?: string;
  canRetry: boolean;
  needsApproval?: boolean;
  canApprove?: boolean;
  external: boolean;
};

export type Job = {
  steps?: { name: string; status: string; duration?: number }[];
  id: number;
  name: string;
  stage: string;
  status: string;
  allowFailure: boolean;
  webUrl: string;
  duration?: number;
  startedAt?: string;
  finishedAt?: string;
};

export type HistoryPage = {
  pipelines: Pipeline[];
  hasMore: boolean;
  headSha: string;
  sourceBranch: string;
  fork: boolean;
  canRun: boolean;
};

export type JobsPage = { jobs: Job[]; pipeline?: Pipeline; hasMore: boolean };
export type LogTail = { text: string; truncated: boolean };

export function pipelineDuration(seconds?: number) {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return "";
  const time = Math.round(seconds);
  return [Math.floor(time / 3600), Math.floor(time / 60) % 60, time % 60]
    .slice(time >= 3600 ? 0 : 1)
    .map((v) => String(v).padStart(2, "0"))
    .join(":");
}

export function running(status: string) {
  return ciGroup(status) === "running";
}

export function uniqueById<T extends { id: number }>(items: T[]) {
  const ids = new Set<number>();
  return items.filter(({ id }) => {
    if (ids.has(id)) return false;
    ids.add(id);
    return true;
  });
}

export function jobStages(jobs: Job[]) {
  const stages = new Map<string, Job[]>();
  for (const job of [...jobs].sort((a, b) => a.id - b.id)) {
    const current = stages.get(job.stage) ?? [];
    current.push(job);
    stages.set(job.stage, current);
  }
  return [...stages.entries()];
}

export function cleanTrace(text: string) {
  return text
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/\x1b\[[\d;?]*[ -/]*[@-~]/g, "")
    .replace(/\r\n/g, "\n")
    .replace(/section_(?:start|end):\d+:[^\r\n]*\r/g, "")
    .replace(/\r/g, "\n")
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "");
}

export function latestJobs(rows: Job[]) {
  const versions = new Map<string, Job>();
  for (const job of rows) {
    const key = job.stage + "\0" + job.name;
    const previous = versions.get(key);
    if (!previous || previous.id < job.id) versions.set(key, job);
  }
  return new Set([...versions.values()].map((job) => job.id));
}

export function traceMatches(text: string, search: string) {
  if (!search) return [];
  const escaped = search.replace(/[.*+?^\x24{}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(escaped, "gi");
  const indices: number[] = [];
  let match;
  while ((match = pattern.exec(text))) indices.push(match.index);
  return indices;
}
