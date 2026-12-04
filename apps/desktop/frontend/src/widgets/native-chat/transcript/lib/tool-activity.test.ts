import { describe, expect, it } from "vitest";
import { isFailedTool, isTurnActivityLive } from "./tool-activity";

describe("tool activity", () => {
  it("keeps failed commands and tools separate from collapsed activity", () => {
    expect(isFailedTool({ status: "failed" })).toBe(true);
    expect(isFailedTool({ status: "error" })).toBe(true);
    expect(isFailedTool({ exitCode: 1 })).toBe(true);
    expect(isFailedTool({ exitCode: 0 })).toBe(false);
    expect(isFailedTool({ status: "completed", exitCode: 0 })).toBe(false);
  });

  it("collapses stale in progress items after a turn has stopped", () => {
    expect(isTurnActivityLive("stopped", false, true, true)).toBe(false);
    expect(isTurnActivityLive("interrupted", false, true, true)).toBe(false);
    expect(isTurnActivityLive("completed", false, true, true)).toBe(false);
    expect(isTurnActivityLive("running", false, true, false)).toBe(true);
    expect(isTurnActivityLive("", false, false, true)).toBe(true);
  });
});
