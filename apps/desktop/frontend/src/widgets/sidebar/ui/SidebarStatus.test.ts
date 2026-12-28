import { expect, test } from "vitest";
import { statusPriority, topChatState } from "./SidebarStatus";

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
