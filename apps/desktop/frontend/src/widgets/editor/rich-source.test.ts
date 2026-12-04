import { describe, expect, it } from "vitest";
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
    expect(isRichEditIntent({ type: "paste" } as Event)).toBe(true);
    expect(isRichEditIntent({ type: "scroll" } as Event)).toBe(false);
    expect(isRichEditIntent({ type: "keydown", key: "Enter" } as unknown as Event)).toBe(true);
    expect(isRichEditIntent({ type: "keydown", key: "b", metaKey: true } as unknown as Event)).toBe(true);
    expect(isRichEditIntent({ type: "keydown", key: "c", metaKey: true } as unknown as Event)).toBe(false);
    expect(isRichEditIntent({ type: "keydown", key: "ArrowDown" } as unknown as Event)).toBe(false);
  });
});
