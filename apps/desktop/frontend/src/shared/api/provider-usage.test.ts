import { describe, expect, it } from "vitest";
import { formatUsageRefreshError } from "./provider-usage";

describe("formatUsageRefreshError", () => {
  it("formats coded usage_timeout errors with provider name", () => {
    const err = Object.assign(new Error("Codex usage refresh timed out"), {
      code: "usage_timeout",
    });
    expect(formatUsageRefreshError("codex", err)).toBe(
      "Codex did not respond in time. Try refreshing again.",
    );
  });

  it("formats raw context deadline exceeded errors gracefully", () => {
    expect(
      formatUsageRefreshError("antigravity", new Error("context deadline exceeded")),
    ).toBe("Antigravity did not respond in time. Try refreshing again.");
  });

  it("strips Error prefix for regular Error instances", () => {
    expect(
      formatUsageRefreshError("claude", new Error("Authentication required")),
    ).toBe("Authentication required");
  });
});
