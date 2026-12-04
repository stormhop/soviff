import { describe, expect, it } from "vitest";
import { looksLikeUrl, matchAgents } from "./NewTabMenu";

describe("new tab menu", () => {
  it("recognises URLs", () => {
    expect(looksLikeUrl("https://example.com")).toBe(true);
    expect(looksLikeUrl("localhost:5173")).toBe(true);
    expect(looksLikeUrl("example.com/docs")).toBe(true);
    expect(looksLikeUrl("src/app.tsx")).toBe(false);
    expect(looksLikeUrl("codex")).toBe(false);
  });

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
