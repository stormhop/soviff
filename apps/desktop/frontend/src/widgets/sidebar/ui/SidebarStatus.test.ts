import { expect, test } from "vitest";
import { statusPriority } from "./SidebarStatus";

test("running work outranks a failure, and a request for you outranks both", () => {
  const order = ["idle", "unread", "failed", "working", "needs"];
  expect([...order].reverse().sort((a, b) => statusPriority(a) - statusPriority(b))).toEqual(order);
});
