import { expect, it } from "vitest";
import { availableModes, normalizeMode } from "./types";

it("resolves native chat permissions against the selected agent", () => {
  const codex = { kind: "codex" };
  expect(availableModes(codex)).toEqual(["ask", "auto", "full-access", "own"]);
  expect(normalizeMode("", codex)).toBe("full-access");
  expect(normalizeMode("accept-edits", codex)).toBe("ask");
  expect(normalizeMode("own", codex)).toBe("own");
  expect(normalizeMode("plan", codex)).toBe("ask");
  expect(availableModes({kind: "claude"})).not.toContain("auto");
});
