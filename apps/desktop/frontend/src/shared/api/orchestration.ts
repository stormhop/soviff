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

export function useWorkers() {
  return useQuery({
    queryKey: ["orchestration"],
    queryFn: () => api<Worker[]>("orchestration/workers"),
  });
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
