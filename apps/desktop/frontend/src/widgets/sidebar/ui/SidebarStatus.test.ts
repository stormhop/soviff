import { expect, test } from "vitest";
import { chatSignal, groupState, statusPriority, topChatState } from "./SidebarStatus";

test("a new failure outranks running work, and a request for you outranks both", () => {
  const order = ["idle", "unread", "working", "failed", "needs"];
  expect([...order].reverse().sort((a, b) => statusPriority(a) - statusPriority(b))).toEqual(order);
});

test("a failure you have read does not hide running work", () => {
  const running = { status: "running" } as const;
  expect(topChatState([running, { status: "failed", unread: true }])).toBe("failed");
  expect(topChatState([{ status: "failed" }, running])).toBe("working");
  expect(topChatState([{ status: "completed" }, { status: "failed" }])).toBe("failed");
});

test("a chat gives one signal", () => {
  expect(chatSignal({ status: "waiting_approval", unread: true })).toBe("needs");
  expect(chatSignal({ status: "completed" }, true, true)).toBe("needs");
  expect(chatSignal({ status: "running", unread: true }, false)).toBe("working");
  expect(chatSignal({ status: "failed", unread: true })).toBe("failed");
  expect(chatSignal({ status: "failed" })).toBe("idle");
  expect(chatSignal({ status: "completed", unread: true })).toBe("unread");
  expect(chatSignal({ status: "completed", unread: true }, false)).toBe("idle");
  expect(chatSignal({ status: "stopped" })).toBe("idle");
});

test("a group shows its strongest signal and forgets read failures", () => {
  expect(groupState([{ status: "failed" }, { status: "completed", unread: true }])).toBe("unread");
  expect(groupState([{ status: "running" }, { status: "waiting_approval" }])).toBe("needs");
  expect(groupState([{ status: "failed" }])).toBe("idle");
});
