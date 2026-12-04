import { SLASH_COMMANDS } from "../../../../entities/harness/model/types";
export function chatCommands(
  kind: string,
  plan: boolean,
  canCompact: boolean,
  hasMessages: boolean,
  running: boolean,
  multipleAgents: boolean
) {
  const list: Array<{ cmd: string; desc: string }> = [];
  if (plan) {
    list.push({ cmd: "/plan", desc: "Run this turn in plan mode" });
  }
  if (canCompact) {
    list.push({ cmd: "/compact", desc: "Compact conversation context" });
  }
  list.push(
    ...SLASH_COMMANDS,
    { cmd: "/clear", desc: "Open a new conversation" },
    { cmd: "/mcp", desc: "Show MCP servers" }
  );
  if (
    hasMessages &&
    !running &&
    ["codex", "claude", "fake"].includes(kind || "")
  ) {
    list.push(
      { cmd: "/fork", desc: "Fork from the latest turn" },
      { cmd: "/btw", desc: "Open a side conversation" },
      { cmd: "/side", desc: "Open a side conversation" }
    );
  }
  if (kind === "claude" || kind === "codex") {
    list.push(
      { cmd: "/init", desc: "Initialize project instructions" },
      { cmd: "/model", desc: "Choose a model" }
    );
    if (kind === "codex")
      list.push({ cmd: "$skill", desc: "Run an agent skill" });
    if (kind === "claude")
      list.push({ cmd: "/skill", desc: "Run an agent skill" });
  }
  if (multipleAgents && hasMessages && !running) {
    list.push({ cmd: "/handoff", desc: "Hand off chat…" });
  }
  return list;
}
