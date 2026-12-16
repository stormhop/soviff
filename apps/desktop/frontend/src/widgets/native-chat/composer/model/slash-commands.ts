import { msg } from "../../../../shared/i18n/use-translate";
import { SLASH_COMMANDS } from "../../../../entities/harness/model/types";
export function chatCommands(
  kind: string,
  plan: boolean,
  canCompact: boolean,
  hasMessages: boolean,
  running: boolean,
  multipleAgents: boolean,
  teamSelected = false
) {
  const list: Array<{ cmd: string; desc: string }> = [];
  if (plan) {
    list.push({ cmd: "/plan", desc: msg("Run this turn in plan mode") });
  }
  if (canCompact) {
    list.push({ cmd: "/compact", desc: msg("Compact conversation context") });
  }
  list.push(
    ...SLASH_COMMANDS.map((command) => ({ ...command, desc: msg(command.desc) })),
    { cmd: "/clear", desc: msg("Open a new conversation") },
    { cmd: "/mcp", desc: msg("Show MCP servers") }
  );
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
