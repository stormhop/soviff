import { expect, it } from "vitest";
import { formatNativeChatFileReference, mentionedFileTokens } from "./file-references";

it("restores file pills from a draft without matching a longer filename", () => {
  const paths = ["one", "both @ two", 'a "quoted" file', 'a "file" with both\' quotes'];
  const tokens = paths.map(formatNativeChatFileReference);
  expect([...mentionedFileTokens("Read " + tokens.join(" and ") + "\n@longer.txt")])
    .toEqual([...tokens, "@longer.txt"]);
  expect(mentionedFileTokens("Read @longer.txt")).not.toContain("@long");
});
