import { msg } from "../../../../shared/i18n/use-translate";
import { SLASH_COMMANDS } from "../../../../entities/harness/model/types";
export function chatCommands(
  kind: string,
  plan: boolean,
  canCompact: boolean,
  hasMessages: boolean,
  running: boolean,
  multipleAgents: boolean,
  teamSelected = false,
  goal = false,
) {
  const list: Array<{ cmd: string; desc: string }> = [];
  if (plan) {
    list.push({ cmd: "/plan", desc: msg("Run this turn in plan mode") });
  }
  if (goal && !teamSelected) {
    list.push({ cmd: "/goal", desc: msg("Work until the goal is met") });
  }
  if (canCompact) {
    list.push({ cmd: "/compact", desc: msg("Compact conversation context") });
  }
  list.push(
    ...SLASH_COMMANDS.map((command) => ({ ...command, desc: msg(command.desc) })),
    { cmd: "/clear", desc: msg("Open a new conversation") },
    { cmd: "/mcp", desc: msg("Show MCP servers") },
    { cmd: "/diff", desc: msg("Show workspace changes") },
    { cmd: "/usage", desc: msg("Show token usage") }
  );
  if (hasMessages) {
    list.push(
      { cmd: "/copy", desc: msg("Copy the latest answer") },
      { cmd: "/rename", desc: msg("Rename this chat") }
    );
  }
  if (
    hasMessages &&
    !running &&
    ["codex", "claude", "fake"].includes(kind || "")
  ) {
    list.push(
      { cmd: "/fork", desc: msg("Fork from the latest turn") },
      { cmd: "/btw", desc: msg("Open a side conversation") },
      { cmd: "/side", desc: msg("Open a side conversation") }
    );
  }
  if (kind === "claude" || kind === "codex") {
    list.push(
      { cmd: "/init", desc: msg("Initialize project instructions") },
      { cmd: "/model", desc: msg(teamSelected ? "Team members" : "Choose a model") }
    );
    if (kind === "codex")
      list.push({ cmd: "$skill", desc: msg("Run an agent skill") });
    if (kind === "claude")
      list.push({ cmd: "/skill", desc: msg("Run an agent skill") });
  }
  if (multipleAgents && hasMessages && !running) {
    list.push({ cmd: "/handoff", desc: msg("Hand off chat…") });
  }
  return list;
}

export function viewCommand(text: string): { cmd: string; rest: string } | null {
  const match = text.trim().match(/^(\/diff|\/usage|\/copy|\/rename)(?:\s+([\s\S]+))?$/i);
  if (!match) return null;
  const cmd = match[1].toLowerCase();
  const rest = match[2]?.trim() ?? "";
  return rest && cmd !== "/rename" ? null : { cmd, rest };
}

export function goalCommand(text: string): "clear" | "pause" | "set" | null {
  const match = text.trim().match(/^\/goal(?:\s+([\s\S]+))?$/i);
  if (!match) return null;
  const rest = match[1]?.trim().toLowerCase();
  return rest === "clear" || rest === "pause" ? rest : "set";
}
