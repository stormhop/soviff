import { expect, it } from "vitest";
import { prepareChatMarkdown } from "./chat-markdown";

const live = (text: string) => prepareChatMarkdown(text, true).trimEnd();

it("shows a streamed table only by complete rows", () => {
  expect(live("Intro\n\n| A | B")).toBe("Intro");
  expect(live("Intro\n\n| A | B |\n")).toBe("Intro");
  expect(live("Intro\n\n| A | B |\n| --- |")).toBe("Intro");
  const table = "Intro\n\n| A | B |\n| --- | --- |";
  expect(live(table + "\n")).toBe(table);
  expect(live(table + "\n| one | tw")).toBe(table);
  expect(live(table + "\n| one | two |\n")).toBe(table + "\n| one | two |");
  expect(live(table + "\n\nAfter")).toBe(table + "\n\nAfter");
});

it("waits for the text after a marker that could change the previous line", () => {
  for (const marker of ["-", "- ", "=", "##", "``", "1."]) expect(live("Intro\n" + marker)).toBe("Intro");
  expect(live("Intro\n- item")).toBe("Intro\n- item");
});

it("keeps the finished text intact", () => {
  for (const text of ["Intro\n\n| A | B |", "Intro\n-", "```\n| code |"]) expect(prepareChatMarkdown(text)).toBe(text);
});

it("closes inline marks while the text inside them is still arriving", () => {
  expect(live("A **bold")).toBe("A **bold**");
  expect(live("A **")).toBe("A");
  expect(live("Run `make te")).toBe("Run `make te`");
  expect(live("Run `")).toBe("Run");
  expect(live("A **bold `co")).toBe("A **bold `co`**");
  expect(live("See [the docs](https://exa")).toBe("See the docs");
  for (const text of ["A **bold** and `a ** b`", "```\na ** b `", "2 * 3 and a_b"]) expect(live(text)).toBe(text);
});
