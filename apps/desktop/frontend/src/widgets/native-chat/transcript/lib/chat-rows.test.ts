import { expect, it } from "vitest";
import { chatRowGap, estimateChatRow, searchChatRows } from "./chat-rows";

it("bounds text estimates and reserves space for attachments", () => {
  const row = { key: "a", kind: "user", text: "Hello" };
  expect(estimateChatRow(row, 600, 13)).toBe(68);
  expect(estimateChatRow({ ...row, images: 1 }, 600, 13)).toBe(156);
  expect(estimateChatRow({ ...row, text: "a\n".repeat(2000) }, 600, 13)).toBe(1600);
  expect(estimateChatRow({ ...row, kind: "thinking" }, 600, 13)).toBe(24);
});

it("accounts for wrapping and line height at the selected chat size", () => {
  const row = { key: "a", kind: "assistant", text: "a".repeat(70) };
  expect(estimateChatRow(row, 600, 12)).toBe(46);
  expect(estimateChatRow(row, 600, 18)).toBe(83);
});

it("finds rows outside the mounted viewport", () => {
  const rows = Array.from({ length: 2000 }, (_, i) => ({
    key: String(i),
    kind: "user",
    text: "Prompt " + i,
  }));
  const hits = [{ id: "1456", count: 1 }];
  expect(searchChatRows(rows, "PROMPT 1456", hits, 0).selected?.key).toBe("1456");
  expect(searchChatRows(rows, "", hits, 0).count).toBe(0);
});

it("navigates occurrences in folded groups and wraps across rows", () => {
  const rows = [
    { key: "a", kind: "tools", text: "", sources: ["first", "second"], groupId: "fold" },
    { key: "b", kind: "assistant", text: "hit" },
  ];
  const hits = [{ id: "first", count: 2 }, { id: "second", count: 1 }, { id: "b", count: 1 }];
  expect(searchChatRows(rows, "hit", hits, 2)).toEqual({
    count: 4, selected: { key: "a", groupId: "fold", occurrence: 2 },
  });
  expect(searchChatRows(rows, "hit", hits, 3).selected?.key).toBe("b");
  expect(searchChatRows(rows, "hit", hits, 4).selected?.occurrence).toBe(0);
});

it("joins activity rows and places the agent after the prompt actions", () => {
  const row = (kind: string) => ({ key: kind, kind, text: "" });
  expect(chatRowGap(undefined, row("turn-status"))).toBe(0);
  expect(chatRowGap(row("assistant"), row("turn-status"))).toBe(16);
  expect(chatRowGap(row("user"), row("turn-status"))).toBe(16);
  expect(chatRowGap(row("turn-status"), row("assistant"))).toBe(16);
  expect(chatRowGap(row("thinking"), row("tools"))).toBe(6);
  expect(chatRowGap(row("assistant"), row("tools"))).toBe(8);
  expect(chatRowGap(row("turn-status"), row("tools"))).toBe(8);
  expect(chatRowGap(row("tools"), row("assistant"))).toBe(16);
});
