import { expect, it } from "vitest";
import { chatRowGap, estimateChatRow, searchChatRows } from "./chat-rows";

it("bounds text estimates and reserves space for attachments", () => {
  const row = { key: "a", kind: "user", text: "Hello" };
  expect(estimateChatRow(row, 600)).toBe(68);
  expect(estimateChatRow({ ...row, images: 1 }, 600)).toBe(156);
  expect(estimateChatRow({ ...row, text: "a\n".repeat(2000) }, 600)).toBe(1600);
  expect(estimateChatRow({ ...row, kind: "thinking" }, 600)).toBe(24);
});

it("finds rows outside the mounted viewport", () => {
  const rows = Array.from({ length: 2000 }, (_, i) => ({
    key: String(i),
    kind: "user",
    text: "Prompt " + i,
  }));
  expect(searchChatRows(rows, "PROMPT 1456")).toEqual([1456]);
  expect(searchChatRows(rows, "")).toEqual([]);
});

it("joins activity rows and places the agent after the prompt actions", () => {
  const row = (kind: string) => ({ key: kind, kind, text: "" });
  expect(chatRowGap(undefined, row("turn-status"))).toBe(0);
  expect(chatRowGap(row("assistant"), row("turn-status"))).toBe(20);
  expect(chatRowGap(row("user"), row("turn-status"))).toBe(0);
  expect(chatRowGap(row("turn-status"), row("assistant"))).toBe(12);
  expect(chatRowGap(row("thinking"), row("tools"))).toBe(6);
  expect(chatRowGap(row("assistant"), row("tools"))).toBe(8);
  expect(chatRowGap(row("turn-status"), row("tools"))).toBe(6);
  expect(chatRowGap(row("tools"), row("assistant"))).toBe(10);
});
