import { describe, expect, it } from "vitest";
import { agentLabel, emptyStateCopy } from "./NativeChatEmptyState";

describe("native chat empty state", () => {
  it("names the agent like Orca", () => {
    expect(agentLabel("codex", "Codex CLI")).toBe("Codex");
    expect(agentLabel("claude", "Claude Code")).toBe("Claude");
    expect(agentLabel("acp", "Gemini")).toBe("Gemini");
    expect(agentLabel()).toBe("the agent");
  });

  it("invites the first message", () => {
    expect(emptyStateCopy("empty", "Codex")).toEqual({
      title: "Start a chat with Codex",
      subtitle: "Ask Codex to inspect code, explain output, or make a change.",
    });
    expect(emptyStateCopy("loading", "Codex").title).toBe("Loading conversation…");
  });
});
