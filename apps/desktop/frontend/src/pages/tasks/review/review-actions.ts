import { useIsMutating, useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api/client";
import { msg } from "../../../shared/i18n/english";
import { formatHostedError } from "../hosted-error";
import type { ReviewRequest } from "../ReviewInbox";

export type ReviewReaction = { content: string; count: number; mine: boolean };
export type CheckResult = {
  id?: string;
  name: string;
  status: string;
  required?: boolean;
  url?: string;
  run?: string;
};
export type PullEvent = { kind: string; actor?: string; at: string; ref?: string; text?: string };
export type PullInfo = {
  headRepo: string;
  owner: string;
  authorAssociation: string;
  commits: number;
  changedFiles: number;
  additions: number;
  deletions: number;
  conversationCount: number;
  mergeState: string;
  decision: string;
  mergeMethods: string[] | null;
  defaultMethod: string;
  canMerge: boolean;
  inQueue: boolean;
  canWrite: boolean;
  canClose: boolean;
  canReopen: boolean;
  canUpdate: boolean;
  canAssign: boolean;
  canLabel: boolean;
  isAuthor: boolean;
  requested: string[] | null;
  participants: string[] | null;
  reviewStates: Record<string, string>;
  checks: CheckResult[] | null;
  issues: { number: number; title: string; url: string; state: string }[] | null;
  events: PullEvent[] | null;
  reactions?: ReviewReaction[];
  truncated?: boolean;
};

export function refreshReview(client: QueryClient, request: ReviewRequest) {
  return Promise.all([
    ...["detail", "card", "pipelines", "jobs"].map((kind) =>
      client.invalidateQueries({ queryKey: ["review-inbox", kind, request] }),
    ),
    client.invalidateQueries({
      queryKey: [
        "review-inbox",
        "queue",
        { provider: request.provider, account: request.account, spaceId: request.spaceId },
      ],
    }),
    client.invalidateQueries({ queryKey: ["hosted-reviews"] }),
  ]);
}

export type InlinePosition = {
  oldPath: string;
  newPath: string;
  oldLine?: number;
  newLine?: number;
  baseSha: string;
  startSha: string;
};

export type LineDraft = { path: string; line: number; text: string; sha: string; position?: InlinePosition };
export type LineDrafts = Record<string, LineDraft>;

export const lineDraftsKey = (request: ReviewRequest) => ["review-line-draft", request];
export const draftId = (path: string, line: number) => line + ":" + path;

export function setLineDraft(client: QueryClient, request: ReviewRequest, id: string, draft?: LineDraft) {
  client.setQueryData<LineDrafts>(lineDraftsKey(request), (current) => {
    const { [id]: _, ...rest } = current ?? {};
    return draft ? { ...rest, [id]: draft } : rest;
  });
}

type Command =
  | { kind: "inline"; expectedSha: string; path: string; position: InlinePosition; text: string }
  | { kind: "edit"; expectedSha: string; mergeEdit: Record<string, unknown> }
  | {
      kind: "merge";
      action: string;
      expectedSha: string;
      targetBranch: string;
      title?: string;
      text?: string;
      mergeOptions?: {
        updated: string;
        removeSourceBranch: boolean;
        mergeCommitMessage: string;
        squashCommitMessage?: string;
      };
    }
  | { kind: "pull"; action: "close" | "reopen" | "draft" | "ready" | "changes"; expectedSha: string; text?: string }
  | { kind: "pull"; action: "inline"; expectedSha: string; path: string; reviewLine: number; text: string }
  | { kind: "pull"; action: "react" | "unreact"; id?: string; text: string }
  | { kind: "approve"; ids: number[]; expectedSha: string; targetBranch: string };

export function useReviewCommand(request: ReviewRequest) {
  const client = useQueryClient();
  const key = ["review-inbox", "write", request];
  const busy = useIsMutating({ mutationKey: key }) > 0;
  const command = useMutation({
    mutationKey: key,
    networkMode: "always",
    retry: false,
    mutationFn: async (operation: Command) => {
      if (operation.kind === "approve") {
        for (const pipelineId of operation.ids) {
          await api("hosted/inbox/pipeline/approve", {
            ...request,
            pipelineId,
            expectedSha: operation.expectedSha,
            targetBranch: operation.targetBranch,
          });
        }
      } else {
        const { kind, ...params } = operation;
        await api("hosted/inbox/" + kind, { ...request, ...params });
        if (operation.kind === "inline") {
          const { newLine, oldLine = 0 } = operation.position;
          setLineDraft(client, request, draftId(operation.path, newLine ?? -oldLine));
        } else if (operation.kind === "pull" && operation.action === "inline") {
          setLineDraft(client, request, draftId(operation.path, operation.reviewLine));
        }
      }
    },
    onSettled: async () => {
      await refreshReview(client, request);
    },
  });
  return {
    busy,
    error: command.error && formatHostedError(request.provider, command.error),
    reset: command.reset,
    submit: (value: Command, onSuccess?: () => void) => {
      if (!client.isMutating({ mutationKey: key })) command.mutate(value, { onSuccess });
    },
  };
}

export function mergeMethodLabel(method: string, lab = false) {
  if (method === "queue") return msg("Add to merge queue");
  if (method === "squash") return msg("Squash and merge");
  if (method === "rebase") return msg("Rebase and merge");
  return lab ? msg("Merge") : msg("Merge pull request");
}

export function pullStatus(pull: PullInfo) {
  if (pull.inQueue) return msg("In the merge queue");
  if (pull.mergeState === "DRAFT") return msg("Draft");
  if (pull.mergeState === "DIRTY") return msg("Merge conflicts must be resolved");
  if (pull.decision === "CHANGES_REQUESTED") return msg("A reviewer requested changes");
  if (pull.decision === "REVIEW_REQUIRED") return msg("Required approvals are missing");
  if (pull.mergeState === "BEHIND") return msg("The branch must be updated before merging");
  if (pull.mergeState === "UNKNOWN") return msg("Checking whether it can be merged");
  if (!pull.canWrite) return msg("Write access is required to merge");
  if (pull.canMerge) return msg("Ready to merge");
  return msg("Merge blocked");
}
