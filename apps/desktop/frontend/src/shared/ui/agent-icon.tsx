import { AgentStateDot } from "./agent-state-dot";
import { msg } from "../i18n/use-translate";
import { queryClient, queryKeys } from "../api/query-client";
import { isAntigravity, type Provider } from "../../entities/provider/model/types";

const labels = { claude: "Claude Code", codex: "Codex", antigravity: "Antigravity" };

function resolveAgent(agent: string) {
  const cached = queryClient.getQueryData<Provider[]>(queryKeys.providers());
  const match = cached?.find((p) => p.id === agent || p.name === agent);
  if (match) {
    if (isAntigravity(match)) return "antigravity";
    return match.kind === "acp" ? match.name || match.id : match.kind;
  }
  if (agent.toLowerCase() === "acp") return "antigravity";
  return agent;
}

export function AgentIcon({ agent, className }: { agent: string; className?: string }) {
  const resolved = resolveAgent(agent);
  const name = resolved.toLowerCase();
  const icon = name.includes("antigravity") || name === "agy" ? "antigravity"
    : name.includes("claude") ? "claude"
    : name.includes("codex") || name === "openai" ? "codex"
    : undefined;
  if (icon) {
    return (
      <img
        src={`/agents/${icon}.svg`}
        alt={labels[icon]}
        width={14}
        height={14}
        draggable={false}
        className={className ? `shrink-0 object-contain ${className}` : "shrink-0 object-contain"}
      />
    );
  }
  return (
    <svg role="img" aria-label={agent || msg("Unknown agent")} className={className} width={14} height={14} viewBox="0 0 24 24" fill="currentColor">
      <text x="12" y="18" textAnchor="middle" fontSize="18">{resolved[0]?.toUpperCase() || "?"}</text>
    </svg>
  );
}

export function SessionAgentIcon({ agent, status }: { agent: string; status?: string }) {
  return (
    <span className="session-agent-icon">
      <AgentIcon agent={agent} className="size-3.5" />
      {status && <AgentStateDot status={status} />}
    </span>
  );
}
