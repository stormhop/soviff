import { describe, expect, it } from "vitest";
import { cleanReleaseNotes } from "./release-notes";

describe("cleanReleaseNotes", () => {
  it("strips redundant release headers and full changelog lines", () => {
    const raw = "What's new in v1.2.0\n- Faster diffs\n- Better updates\n**Full Changelog**: https://example.com";
    expect(cleanReleaseNotes(raw)).toBe("- Faster diffs\n- Better updates");
  });

  it("splits single-line plus-delimited notes into bullets", () => {
    expect(cleanReleaseNotes("First fix + Second fix")).toBe("- First fix\n- Second fix");
  });
});
