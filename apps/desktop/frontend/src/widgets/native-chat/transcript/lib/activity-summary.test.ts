import { describe, expect, it } from "vitest";
import { formatActivityDuration, summarizeActivity } from "./activity-summary";

describe("activity summary", () => {
  it("formats completed work time and command count", () => {
    expect(summarizeActivity("2026-12-03T10:00:00Z", "2026-12-03T10:01:42Z", 7)).toBe("Worked for 1 min 42 s, 7 commands");
  });

  it("uses singular for one command", () => {
    expect(summarizeActivity("2026-12-03T10:00:00Z", "2026-12-03T10:00:12Z", 1)).toBe("Worked for 12 s, 1 command");
  });

  it("handles missing and reversed timestamps", () => {
    expect(formatActivityDuration("invalid")).toBe("0 s");
    expect(formatActivityDuration("2026-12-03T10:00:12Z", "2026-12-03T10:00:00Z")).toBe("0 s");
  });
});
