import { expect, it } from "vitest";
import { chatCommands } from "./slash-commands";
it("limits commands to the agent and conversation state", () => {
  const catalog = (kind: string, running: boolean) =>
    chatCommands(kind, true, true, true, running, false).map((c) => c.cmd);
  expect(catalog("claude", false)).toContain("/skill");
  expect(catalog("codex", false)).toContain("$skill");
  expect(catalog("claude", false)).not.toContain("$skill");
  expect(catalog("codex", true)).not.toContain("/fork");
  expect(catalog("codex", false)).toContain("/btw");
});

it("describes the assigned models instead of offering a model change in a team", () => {
  const model = (team: boolean) => chatCommands("codex", true, true, true, false, false, team).find(c => c.cmd === "/model");
  expect(model(true)?.desc).toBe("Team members");
  expect(model(false)?.desc).toBe("Choose a model");
});
