import { expect, it } from "vitest";
import { sidebarState } from "../../../widgets/sidebar/ui/SidebarStatus";
import { chatStatus } from "./chat-status";

it("asks for attention when a team waits for a decision", () => {
  expect(chatStatus({ status: "completed", needsDecision: true })).toBe("needs");
  expect(sidebarState(chatStatus({ status: "completed", needsDecision: true }), true)).toBe("needs");
  expect(chatStatus({ status: "completed" })).toBe("completed");
});

it("keeps showing a working team", () => {
  expect(chatStatus({ status: "running", needsDecision: true })).toBe("running");
  expect(chatStatus({ status: "waiting_approval", needsDecision: true })).toBe("waiting_approval");
});
