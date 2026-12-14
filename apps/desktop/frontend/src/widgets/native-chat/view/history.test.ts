import { describe, expect, it } from "vitest";
import { latestActiveTurnId } from "./history";

describe("latestActiveTurnId", () => {
  it("skips reverted turns", () => {
    expect(latestActiveTurnId([
      { id: "first", status: "completed" },
      { id: "second", status: "reverted" },
    ])).toBe("first");
  });

  it("returns undefined when every turn is reverted", () => {
    expect(latestActiveTurnId([{ id: "first", status: "reverted" }])).toBeUndefined();
  });
});
