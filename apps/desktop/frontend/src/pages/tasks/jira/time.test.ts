import { describe, expect, it } from "vitest";
import { formatDuration, parseDuration, weekDates, workDates } from "./time";
import { addDays, weekStart } from "../../../shared/lib/calendar";

describe("work time", () => {
  it("reads the formats people type in Jira", () => {
    expect(["1h 30m", "1h30m", "1.5", "1,5", "45m", "2h", "1ч 30м", "30 мин", "2d 4h", "1д"].map((text) => parseDuration(text)! / 60))
      .toEqual([90, 90, 90, 90, 45, 120, 90, 30, 1200, 480]);
    expect(parseDuration("1d", 7.5)).toBe(27000);
    for (const text of ["", "abc", "1x", "h", "-1", "1h 2h"]) expect(parseDuration(text)).toBeNull();
  });

  it("prints hours, and days when the work day is known", () => {
    expect([0, 1800, 5400, 28800].map((seconds) => formatDuration(seconds))).toEqual(["0h", "30m", "1h 30m", "8h"]);
    expect([57600, 21600, 36000].map((seconds) => formatDuration(seconds, 8))).toEqual(["2d", "6h", "1d 2h"]);
  });

  it("builds Monday weeks and skips weekends in periods", () => {
    expect(weekStart("2026-12-27")).toBe("2026-12-21");
    expect(weekStart("2026-12-21")).toBe("2026-12-21");
    expect(weekDates("2026-12-28").at(-1)).toBe("2027-01-03");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(workDates("2026-12-24", "2026-12-29")).toEqual(["2026-12-24", "2026-12-25", "2026-12-28", "2026-12-29"]);
    expect(workDates("2026-12-25", "2026-12-24")).toEqual([]);
  });
});
