import { useQuery } from "@tanstack/react-query";
import { api } from "../../../shared/api/client";
import { msg } from "../../../shared/i18n/use-translate";
import type { ReviewRequest } from "../ReviewInbox";
import { running } from "./pipelines";

export type Reaction = { name: string; users: string[]; mine: boolean };
export type CardMember = { name?: string; avatarUrl?: string; canMerge?: boolean; review?: string };
export type MergeCheck = { id: string; status: string };
export type CardStage = { name: string; status: string; jobs: number };
export type CardPipeline = {
  id: number;
  status: string;
  sha: string;
  ref: string;
  webUrl: string;
  updatedAt?: string;
  stages: CardStage[];
  artifacts: { job: string; size: number; url: string }[];
};
export type MergeCard = {
  me?: string;
  reactions: Reaction[];
  members: Record<string, CardMember>;
  participants: string[];
  issues: { id: string; title: string; url: string; state: string; closes: boolean }[];
  estimate: number;
  spent: number;
  merge: { status: string; allowed: boolean; autoMerge: boolean; checks: MergeCheck[] };
  pipeline?: CardPipeline;
  unavailable: ("reactions" | "participants" | "issues" | "members" | "checks" | "pipeline")[];
};

export const cardKey = (request: ReviewRequest) => ["review-inbox", "card", request];

export function useMergeCard(request: ReviewRequest) {
  return useQuery({
    queryKey: cardKey(request),
    queryFn: ({ signal }) => api<MergeCard>("hosted/inbox/card", request, signal),
    enabled: request.provider === "GitLab",
    retry: false,
    refetchInterval: (query) =>
      query.state.error ? false : running(query.state.data?.pipeline?.status ?? "") ? 15_000 : 60_000,
  });
}

const reasons: Record<string, string> = {
  not_approved: "Required approvals are missing",
  conflict: "Merge conflicts must be resolved",
  discussions_not_resolved: "Open threads must be resolved",
  draft_status: "The merge request is a draft",
  ci_must_pass: "The pipeline must succeed",
  ci_still_running: "The pipeline must finish first",
  need_rebase: "The source branch must be rebased",
  requested_changes: "A reviewer requested changes",
  merge_request_blocked: "Another merge request must be merged first",
  jira_association_missing: "The title or description must mention a Jira issue",
  status_checks_must_pass: "External status checks must pass",
  commits_status: "The source branch is missing or has no commits",
  broken_status: "The source branch is missing or has no commits",
  policies_denied: "Security policies must be satisfied",
  security_policy_violations: "Security policies must be satisfied",
  security_policy_pipeline_check: "Security policies must be satisfied",
  locked_paths: "Another person locked files in this change",
  locked_lfs_files: "Another person locked files in this change",
  merge_time: "Merging is allowed later",
  title_regex: "The title does not match the project format",
};
const waiting = new Set(["checking", "unchecked", "preparing", "approvals_syncing"]);

export function checkText(id: string) {
  return reasons[id] ? msg(reasons[id]) : id.replaceAll("_", " ");
}

export function mergeBlock(merge: MergeCard["merge"]) {
  const failed = merge.checks.filter((check) => check.status === "failed" && check.id !== "not_open").map((check) => check.id);
  const checking =
    waiting.has(merge.status) || merge.checks.some((check) => check.status === "checking" && check.id !== "not_open");
  if (!failed.length && !checking && merge.status && !["mergeable", "not_open"].includes(merge.status)) failed.push(merge.status);
  const texts = [...new Set(failed.map(checkText))];
  return { state: texts.length ? "blocked" : checking ? "checking" : "ready", reasons: texts } as const;
}

export const reactionEmoji: Record<string, string> = {
  thumbsup: "👍",
  thumbsdown: "👎",
  heart: "❤️",
  tada: "🎉",
  rocket: "🚀",
  eyes: "👀",
  fire: "🔥",
  clap: "👏",
  smile: "😄",
  laughing: "😆",
  joy: "😂",
  thinking: "🤔",
  confused: "😕",
  open_mouth: "😮",
  cry: "😢",
  sob: "😭",
  rage: "😡",
  pray: "🙏",
  muscle: "💪",
  ok_hand: "👌",
  wave: "👋",
  raised_hands: "🙌",
  "100": "💯",
  white_check_mark: "✅",
  heavy_check_mark: "✔️",
  x: "❌",
  warning: "⚠️",
  bug: "🐛",
  bulb: "💡",
  star: "⭐",
  sunglasses: "😎",
  coffee: "☕",
};

export function shownReactions(list: Reaction[]) {
  const pinned = ["thumbsup", "thumbsdown"].map(
    (name) => list.find((item) => item.name === name) ?? { name, users: [], mine: false },
  );
  return [...pinned, ...list.filter((item) => item.name !== "thumbsup" && item.name !== "thumbsdown")];
}

export function fileSize(bytes: number) {
  if (bytes < 1024) return bytes + " B";
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return value.toFixed(value < 10 ? 1 : 0) + " " + units[unit];
}
