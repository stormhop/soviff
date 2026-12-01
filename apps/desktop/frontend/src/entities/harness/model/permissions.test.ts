import { describe, expect, it } from "vitest";
import { availableModes, normalizeMode } from "./types";

describe("Codex permissions", () => {
  const provider = { kind: "codex" };

  it("opens existing Ask and Auto-edit threads with Default permissions", () => {
    expect(availableModes(provider)).toEqual(["auto", "plan", "full"]);
    for (const previous of ["ask", "auto", ""]) {
      expect(normalizeMode(previous, provider)).toBe("auto");
    }
    expect(normalizeMode("plan", provider)).toBe("plan");
    expect(normalizeMode("full", provider)).toBe("full");
  });

  it("retains separate approval modes for API connections", () => {
    expect(normalizeMode("ask", { kind: "openai" })).toBe("ask");
    expect(availableModes({ kind: "openai" })).not.toContain("full");
  });

  it("requests approvals when the connected backend still advertises Auto-edit and Ask", () => {
    const previousBackend = { kind: "codex", capabilities: { modes: ["plan", "ask", "auto", "full"] } };
    expect(availableModes(previousBackend)).toEqual(["ask", "plan", "full"]);
    expect(normalizeMode("auto", previousBackend)).toBe("ask");
  });
});
