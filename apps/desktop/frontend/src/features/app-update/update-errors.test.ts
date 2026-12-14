import { describe, expect, it } from "vitest";
import { friendlyUpdateError } from "./update-errors";

describe("friendlyUpdateError", () => {
  it("hides service URLs and surfaces timeout guidance", () => {
    const message = friendlyUpdateError(
      'Get "https://github.com/stormhop/soviff/releases/latest/download/latest.json": i/o timeout',
      "check for updates",
    );
    expect(message).toContain("timed out");
    expect(message).not.toContain("github.com");
    expect(message).not.toContain("latest.json");
  });

  it("handles permission and verification errors", () => {
    expect(friendlyUpdateError("permission denied", "install the update")).toContain("permission");
    expect(friendlyUpdateError("checksum mismatch", "install the update")).toContain("verified");
    expect(friendlyUpdateError("signature mismatch", "install the update")).toContain("verified");
  });

  it("returns already friendly messages as-is", () => {
    const existing = "Could not check for updates. Try later.";
    expect(friendlyUpdateError(existing, "check for updates")).toBe(existing);
  });
});
