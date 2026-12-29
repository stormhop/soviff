import { describe, expect, it } from "vitest";
import { acceptConflict, conflictBlocks } from "./conflict-blocks";

describe("Git conflicts in an editable diff", () => {
  const block = "<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> topic\n";
  it.each([["current", "ours\n"], ["incoming", "theirs\n"], ["both", "ours\ntheirs\n"]] as const)(
    "accepts %s without rewriting other conflicts or surrounding edits", (choice, replacement) => {
      const prefix = "Start 🛠\n" + block + "manual edit\n";
      const text = prefix + block + "end";
      const result = conflictBlocks(text);
      expect(result.incomplete).toBe(false);
      expect(result.blocks).toHaveLength(2);
      const second = result.blocks[1];
      expect(text.slice(0, second.start) + acceptConflict(text, second, choice) + text.slice(second.end))
        .toBe(prefix + replacement + "end");
    },
  );

  it("omits diff3 ancestors and preserves CRLF, empty sides and custom marker widths", () => {
    const text = "<<<<<<<< ours\r\n|||||||| base\r\nold\r\n========\r\nnew\r\n>>>>>>>> theirs";
    const result = conflictBlocks(text);
    expect(result.incomplete).toBe(false);
    expect(acceptConflict(text, result.blocks[0], "both")).toBe("new\r\n");
    expect(acceptConflict(text, result.blocks[0], "current")).toBe("");
  });

  it("ignores Markdown underlines and inline text", () => {
    expect(conflictBlocks("Heading\n=========\nText <<<<<<< HEAD\n")).toEqual({ blocks: [], incomplete: false });
  });

  it.each(["<<<<<<< HEAD\n", ">>>>>>> topic", "<<<<<<< HEAD\n>>>>>>> topic", "<<<<<<< HEAD\n" + block,
    block.replace("=======", "=======\n=======")])("leaves broken markers for manual editing", (text) => {
    expect(conflictBlocks(text).incomplete).toBe(true);
  });
});
