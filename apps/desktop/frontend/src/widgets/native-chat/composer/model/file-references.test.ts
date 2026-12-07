import { expect, it } from "vitest";
import {
  appendInlineReference,
  formatNativeChatFileReference,
  formatNativeChatImageReference,
  mentionedFileTokens,
  promptTokens,
  removeImageReferenceToken,
} from "./file-references";

it("tokenizes file references with spaces and image references", () => {
  const fileToken = formatNativeChatFileReference("/Users/test/my file.pdf");
  const imgToken = formatNativeChatImageReference(1);
  const line = `Check ${fileToken} and ${imgToken} please`;
  expect(promptTokens(line)).toEqual([
    "Check",
    " ",
    '@"/Users/test/my file.pdf"',
    " ",
    "and",
    " ",
    "[Image #1]",
    " ",
    "please",
  ]);
  expect(mentionedFileTokens(line).has(fileToken)).toBe(true);
});

it("appends inline references with clean spacing", () => {
  expect(appendInlineReference("", "@/tmp/a.txt")).toBe("@/tmp/a.txt ");
  expect(appendInlineReference("Look at", "@/tmp/a.txt")).toBe(
    "Look at @/tmp/a.txt ",
  );
  expect(appendInlineReference("Look at ", "[Image #1]")).toBe(
    "Look at [Image #1] ",
  );
});

it("removes and renumbers image references cleanly", () => {
  expect(removeImageReferenceToken("[Image #1] ", 1)).toBe("");
  expect(
    removeImageReferenceToken("Compare [Image #1] and [Image #2] with [Image #3]", 2),
  ).toBe("Compare [Image #1] and with [Image #2]");
  expect(removeImageReferenceToken("[Image #1] [Image #2] ", 1)).toBe(
    "[Image #1] ",
  );
});
