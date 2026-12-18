import { useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { create } from "zustand";
import { api } from "./client";
import type { Approval } from "../../entities/session/model/types";

export type WorkerAction = {
  kind: string;
  target?: string;
  active?: boolean;
};

export type Worker = {
  id: string;
  coordinator: string;
  role?: "implementation" | "review" | "research";
  startedAt?: string;
  endedAt?: string;
  requestedAt?: string;
  historical?: boolean;
  canReplace?: boolean;
  canClarify?: boolean;
  refused?: boolean;
  spec?: string;
  result?: string;
  runId?: string;
  reason?: string;
  effort?: string;
  requestedModel?: string;
  passedModel?: string;
  confirmedModel?: string;
  branch?: string;
  workspaceName?: string;
  reviewOf?: string;
  verdict?: "approved" | "changes_requested";
  taskStatus?: string;
  retryOf?: string;
  superseded?: boolean;
  stopped?: boolean;
  startFailures?: number;
  threadId: string;
  workspaceId: string;
  taskId?: string;
  title: string;
  stage?: string;
  status: string;
  threadStatus?: string;
  agent: string;
  keepOpen?: boolean;
  model?: string;
  updatedAt?: string;
  releasedAt?: string | null;
  totalTokens?: number;
  currentAction?: WorkerAction;
  pendingApprovals?: Approval[];
};

type TeamApprovalVisibility = {
  visibleByCoordinator: Record<string, string>;
  setVisible: (coordinatorId: string, approvalId?: string) => void;
};

export const useTeamApprovalVisibilityStore = create<TeamApprovalVisibility>((set) => ({
  visibleByCoordinator: {},
  setVisible: (coordinatorId, approvalId) =>
    set((state) => {
      const visibleByCoordinator = { ...state.visibleByCoordinator };
      if (approvalId) visibleByCoordinator[coordinatorId] = approvalId;
      else delete visibleByCoordinator[coordinatorId];
      return { visibleByCoordinator };
    }),
}));

export function useWorkers(coordinatorId: string) {
  return useQuery({
    queryKey: ["orchestration", "dock", coordinatorId],
    queryFn: () => api<Worker[]>("orchestration/workers", { threadId: coordinatorId }),
    enabled: !!coordinatorId,
  });
}

export type QueuedTask = {
  id: string;
  title: string;
  stage?: string;
  reason?: string;
  role?: string;
  status: "ready" | "pending" | "blocked";
};

export function useQueuedTasks(coordinatorId: string) {
  return useQuery({
    queryKey: ["orchestration", "dock", "queue", coordinatorId],
    queryFn: () => api<QueuedTask[]>("orchestration/queue", { threadId: coordinatorId }),
    enabled: !!coordinatorId,
  });
}

export function useWorkerIndex<T = Worker[]>(select?: (workers: Worker[]) => T) {
  return useQuery({
    queryKey: ["orchestration", "index"],
    queryFn: () => api<Worker[]>("orchestration/worker-index"),
    select,
  });
}

export function useThreadWorker(threadId: string) {
  return useWorkerIndex(useCallback((workers: Worker[]) => {
    if (!threadId) return;
    for (let i = workers.length - 1; i >= 0; i--) {
      const worker = workers[i];
      if (worker.threadId !== threadId) continue;
      const { id, title, agent, coordinator, canClarify } = worker;
      return { id, title, agent, coordinator, canClarify };
    }
  }, [threadId])).data;
}

export function stopBackgroundTask(threadId: string, itemId: string) {
  return api<boolean>("thread/stop-task", { id: threadId, itemId });
}

export function stopWorker(dispatchId: string) {
  return api<boolean>("orchestration/worker-stop", { id: dispatchId });
}

export function clearFailedWorkers(coordinatorId: string) {
  return api<{ cleared: number }>("orchestration/worker-clear-failed", { threadId: coordinatorId });
}

export function approveWorkerPrompt(approvalId: string, decision: string, feedback?: string) {
  return api<Approval>("orchestration/worker-approve", { id: approvalId, decision, feedback });
}
