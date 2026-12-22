import { msg } from "../../../../shared/i18n/use-translate";
import type { Item, SubagentPayload, SubagentStep } from "../../../../entities/session/model/types";

export type SubagentState = "working" | "needs-you" | "completed" | "failed" | "stopped";

export type SubagentView = {
  id: string;
  name: string;
  agentType?: string;
  state: SubagentState;
  prompt: string;
  result: string;
  steps: SubagentStep[];
  stepsDropped: number;
  latest?: SubagentStep;
  durationMs?: number;
  tokenCount?: number;
  toolUses?: number;
  background: boolean;
  quietSince?: string;
  taskId?: string;
  endedAs?: string;
};

type LegacyPayload = SubagentPayload & {
  Tool?: string;
  Prompt?: string;
  Result?: string;
  AgentsStates?: Record<string, { Status?: string; Message?: string }>;
};

export function subagentView(item: Item): SubagentView {
  const raw = (item.payload || {}) as LegacyPayload;
  const states = raw.agentsStates || raw.AgentsStates || {};
  const legacyResult = Object.values(states)
    .map((s) => {
      const st = s as { status?: string; Status?: string; message?: string; Message?: string };
      return [st.status || st.Status, st.message || st.Message].filter(Boolean).join(" · ");
    })
    .filter(Boolean)
    .join("\n\n");
  const steps = raw.steps || [];
  let state: SubagentState;
  if (item.status === "in_progress") {
    state = raw.needsYou ? "needs-you" : "working";
  } else if (item.endedAs === "stopped" || raw.status === "stopped") {
    state = "stopped";
  } else if (item.status === "failed" || raw.status === "failed" || item.endedAs === "interrupted") {
    state = item.endedAs === "interrupted" ? "stopped" : "failed";
  } else {
    state = "completed";
  }
  return {
    id: item.id,
    name: raw.name || raw.tool || raw.Tool || msg("Subagent"),
    agentType: raw.agentType,
    state,
    prompt: raw.prompt || raw.Prompt || "",
    result: raw.result || raw.Result || legacyResult,
    steps,
    stepsDropped: raw.stepsDropped || 0,
    latest: steps.length ? steps[steps.length - 1] : undefined,
    durationMs: raw.durationMs,
    tokenCount: raw.tokenCount,
    toolUses: raw.toolUses,
    background: !!raw.background,
    quietSince: state === "working" ? raw.lastActivityAt : undefined,
    taskId: raw.taskId,
    endedAs: item.endedAs,
  };
}

export function subagentStateLabel(state: SubagentState): string {
  switch (state) {
    case "working":
      return msg("Working");
    case "needs-you":
      return msg("Needs you");
    case "completed":
      return msg("Completed");
    case "failed":
      return msg("Failed");
    case "stopped":
      return msg("Stopped");
  }
}

export function subagentStepText(step: SubagentStep): string {
  const running = step.status === "running";
  const v0 = step.title;
  switch (step.kind) {
    case "command":
    case "mcp_tool":
    case "tool":
      return running ? msg("Running {{v0}}", { v0 }) : msg("Ran {{v0}}", { v0 });
    case "read":
      return running ? msg("Reading {{v0}}", { v0 }) : msg("Read {{v0}}", { v0 });
    case "file_change":
      return running ? msg("Editing {{v0}}", { v0 }) : msg("Edited {{v0}}", { v0 });
    case "search":
      return running ? msg("Searching {{v0}}", { v0 }) : msg("Searched {{v0}}", { v0 });
    case "web":
      return running ? msg("Searching web: {{v0}}", { v0 }) : msg("Searched web: {{v0}}", { v0 });
    case "subagent":
      return msg("Subagent: {{v0}}", { v0 });
    default:
      return v0;
  }
}

export function formatSubagentTokens(tokens?: number): string {
  if (!tokens || tokens <= 0) return "";
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`;
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}k`;
  return String(tokens);
}
