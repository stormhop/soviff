import { expect, it } from "vitest";
import { approvalModeInfo, availableModes, normalizeMode } from "./types";

it("resolves native chat permissions against the selected agent", () => {
  const codex = { kind: "codex" };
  expect(availableModes(codex)).toEqual(["ask", "auto", "full-access", "own"]);
  expect(normalizeMode("", codex)).toBe("full-access");
  expect(normalizeMode("accept-edits", codex)).toBe("ask");
  expect(normalizeMode("own", codex)).toBe("own");
  expect(normalizeMode("plan", codex)).toBe("ask");
  expect(availableModes({kind: "claude"})).not.toContain("auto");
});

it("uses permission labels and per-provider descriptions", () => {
  const claude = { id: "claude", name: "Claude", kind: "claude" };
  const codex = { id: "codex", name: "Codex", kind: "codex" };
  const antigravity = { id: "antigravity", name: "Antigravity", kind: "acp", binary: "agy" };

  expect(approvalModeInfo("ask", claude)).toMatchObject({
    name: "Ask for approval",
    desc: "Asks before edits and commands your settings don't allow",
  });
  expect(approvalModeInfo("ask", codex)).toMatchObject({
    name: "Ask for approval",
    desc: "Asks before edits or commands it isn't already allowed to make",
  });
  expect(approvalModeInfo("accept-edits", claude).desc).toBe(
    "Approves file edits and file commands; asks for the rest",
  );
  expect(approvalModeInfo("accept-edits", antigravity).desc).toBe(
    "Approves file edits; asks for the rest",
  );
  expect(approvalModeInfo("auto", codex)).toMatchObject({
    name: "Approve for me",
    desc: "Reviews approval requests for you",
  });
  expect(approvalModeInfo("full-access", codex).desc).toBe(
    "Never asks; can edit any file and use the network",
  );
  expect(approvalModeInfo("full-access", claude).desc).toBe(
    "Never asks before edits or commands",
  );
  expect(approvalModeInfo("own", claude)).toMatchObject({
    name: "Claude Code settings",
    desc: "Uses your Claude Code permission settings.",
  });
  expect(approvalModeInfo("own", antigravity)).toMatchObject({
    name: "Antigravity settings",
    desc: "Uses your Antigravity permission settings.",
  });
});
