import type { Agent } from "../../shared/api/activity";

export const lanes = ["Needs You", "Working", "Failed", "Done", "Idle"] as const;
export type Lane = (typeof lanes)[number];
export type DashboardFilter = Lane | "All";

export function agentLane(agent: Pick<Agent, "approvalId" | "status" | "updatedAt">, now: number): Lane {
  if (agent.approvalId || agent.status === "waiting_approval" || agent.status === "paused") return "Needs You";
  if (agent.status === "running" || agent.status === "starting") return "Working";
  if (agent.status === "failed") return "Failed";
  if (agent.status === "completed" && now - Date.parse(agent.updatedAt) < 30 * 60 * 1000) return "Done";
  return "Idle";
}

export function agentRevision(agent: Agent) {
  return agent.approvalId ? "approval:" + agent.approvalId : agent.updatedAt;
}

export function groupAgents(agents: Agent[], now: number) {
  const groups: Record<Lane, Agent[]> = { "Needs You": [], Working: [], Failed: [], Done: [], Idle: [] };
  for (const agent of agents) groups[agentLane(agent, now)].push(agent);
  return groups;
}
