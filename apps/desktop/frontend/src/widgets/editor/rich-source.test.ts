import { describe, expect, it } from "vitest";
import { requiresMarkdownSource } from "./markdown-mode";
import { richMarkdownSource } from "./Rich";

describe("richMarkdownSource", () => {
  const loaded = { value: "* item\n\nSee [docs][1].\n\n[1]: https://example.invalid\n", markdown: "- item\n\nSee [docs](https://example.invalid).\n" };

  it("keeps the file text while the rich editor only normalizes it", () => {
    expect(richMarkdownSource(loaded, loaded.markdown)).toBe(loaded.value);
  });

  it("returns the edited markdown once the content changes", () => {
    expect(richMarkdownSource(loaded, "- item\n- second\n")).toBe("- item\n- second\n");
  });

  it("uses the editor markdown before the file is loaded", () => {
    expect(richMarkdownSource(null, "text\n")).toBe("text\n");
  });
});

describe("isRichEditIntent", () => {
  it("treats typing, pasting and formatting shortcuts as edits", async () => {
    const { isRichEditIntent } = await import("./Rich");
    expect(isRichEditIntent({ type: "beforeinput" } as Event)).toBe(true);
    for (const type of ["input", "textInput"])
      expect(isRichEditIntent({ type } as Event)).toBe(true);
    expect(isRichEditIntent({ type: "keydown", key: "я" } as KeyboardEvent)).toBe(true);
    expect(isRichEditIntent({ type: "paste" } as Event)).toBe(true);
    expect(isRichEditIntent({ type: "scroll" } as Event)).toBe(false);
    expect(isRichEditIntent({ type: "keydown", key: "Enter" } as unknown as Event)).toBe(true);
    expect(isRichEditIntent({ type: "keydown", key: "b", metaKey: true } as unknown as Event)).toBe(true);
    expect(isRichEditIntent({ type: "keydown", key: "c", metaKey: true } as unknown as Event)).toBe(false);
    expect(isRichEditIntent({ type: "keydown", key: "ArrowDown" } as unknown as Event)).toBe(false);
  });
});

it("keeps lossy Markdown formats in source mode", () => {
  expect(requiresMarkdownSource("mdx", "import Panel from './Panel'")).toBe(true);
  expect(requiresMarkdownSource("md", "a <!-- hidden --> b")).toBe(true);
  expect(requiresMarkdownSource("md", "<Panel level={2}>Welcome</Panel>")).toBe(true);
  expect(requiresMarkdownSource("md", "---\r\ntitle: Test\r\n---\r\n")).toBe(true);
  expect(requiresMarkdownSource("md", "    <!-- example -->")).toBe(false);
  expect(requiresMarkdownSource("md", "# Heading\n\n- Item")).toBe(false);
});
