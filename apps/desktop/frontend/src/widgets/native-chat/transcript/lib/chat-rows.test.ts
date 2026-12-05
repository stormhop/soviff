import { expect, it } from "vitest";
import { chatRowGap, estimateChatRow, searchChatRows } from "./chat-rows";

it("bounds text estimates and reserves space for attachments", () => {
  const row = { key: "a", kind: "user", text: "Hello" };
  expect(estimateChatRow(row, 600)).toBe(54);
  expect(estimateChatRow({ ...row, images: 1 }, 600)).toBe(142);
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

it("joins one-line activity rows and the turn bar like Orca", () => {
  const row = (kind: string) => ({ key: kind, kind, text: "" });
  expect(chatRowGap(undefined, row("user"))).toBe(0);
  expect(chatRowGap(row("user"), row("turn-status"))).toBe(20);
  expect(chatRowGap(row("turn-status"), row("assistant"))).toBe(8);
  expect(chatRowGap(row("thinking"), row("tools"))).toBe(6);
  expect(chatRowGap(row("assistant"), row("tools"))).toBe(8);
  expect(chatRowGap(row("tools"), row("assistant"))).toBe(20);
});
