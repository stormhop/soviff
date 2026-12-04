import { useQuery } from "@tanstack/react-query";
import { api } from "./client";

export type Worker = {
  id: string;
  coordinator: string;
  threadId: string;
  workspaceId: string;
  title: string;
  status: string;
  agent: string;
};

export function useWorkers() {
  return useQuery({
    queryKey: ["orchestration"],
    queryFn: () => api<Worker[]>("orchestration/workers"),
  });
}
