import { useQuery } from "@tanstack/react-query";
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
  status: "ready" | "pending" | "blocked";
};

export function useQueuedTasks(coordinatorId: string) {
  return useQuery({
    queryKey: ["orchestration", "dock", "queue", coordinatorId],
    queryFn: () => api<QueuedTask[]>("orchestration/queue", { threadId: coordinatorId }),
    enabled: !!coordinatorId,
  });
}

export function useWorkerIndex() {
  return useQuery({
    queryKey: ["orchestration", "index"],
    queryFn: () => api<Worker[]>("orchestration/worker-index"),
  });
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
