import { api } from "./client";
import { useQuery } from "@tanstack/react-query";
import { queryClient } from "./query-client";

import type {
  Automation,
  AutomationRun,
} from "../../entities/automation/model/generated-automations";
export type { Automation, AutomationRun };
export type Definition = Omit<
  Automation,
  "id" | "createdAt" | "updatedAt" | "nextRun" | "lastRun"
>;
export const useAutomations = () =>
  useQuery({
    queryKey: ["automations", "list"],
    queryFn: () => api<Automation[]>("automations/list"),
  });
export const useRuns = (id: string) =>
  useQuery({
    queryKey: ["automations", "runs", id],
    queryFn: () => api<AutomationRun[]>("automations/runs", { id }),
    enabled: !!id,
  });
export async function changeAutomation<T>(
  action: string,
  id: string,
  automation?: Definition,
) {
  const result = await api<T>("automations/" + action, { id, automation });
  await queryClient.invalidateQueries({ queryKey: ["automations"] });
  return result;
}
