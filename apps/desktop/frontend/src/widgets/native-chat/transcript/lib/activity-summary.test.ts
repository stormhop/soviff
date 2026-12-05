import { describe, expect, it } from "vitest";
import { formatMessageTimestamp } from "./activity-summary";

describe("activity summary", () => {
  it("uses the turn timestamp for persisted messages without a recorded time", () => {
    const turn = "2026-12-04T10:00:00Z";
    const zero = "0001-01-01T00:00:00Z";
    expect(formatMessageTimestamp(zero, Date.parse(turn), turn)).toBe(formatMessageTimestamp(turn, Date.parse(turn)));
    expect(formatMessageTimestamp(zero, Date.parse(turn))).toBe("");
  });
});
