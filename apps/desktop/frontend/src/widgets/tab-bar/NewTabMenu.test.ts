import { describe, expect, it } from "vitest";
import { matchAgents } from "./NewTabMenu";

describe("new tab menu", () => {
  it("filters agents by name or id", () => {
    const agents = [
      { id: "codex", name: "Codex CLI" },
      { id: "claude", name: "Claude Code" },
    ];
    expect(matchAgents(agents, "").length).toBe(2);
    expect(matchAgents(agents, "clau").map((a) => a.id)).toEqual(["claude"]);
    expect(matchAgents(agents, "CLI").map((a) => a.id)).toEqual(["codex"]);
  });
});
