import { describe, expect, it } from "vitest";
import { addMonths, fromLocalDateTime, monthDays, parseClock, shiftClock, toLocalDateTime, validDate } from "./calendar";

describe("calendar", () => {
  it("lays a month out in whole weeks from Monday", () => {
    const days = monthDays("2026-12-30");
    expect(days).toHaveLength(42);
    expect(days[0]).toBe("2026-11-30");
    expect(days[41]).toBe("2027-01-10");
  });
  it("keeps the day inside a shorter month", () => {
    expect(addMonths("2027-01-31", 1)).toBe("2027-02-28");
    expect(addMonths("2028-03-31", -1)).toBe("2028-02-29");
    expect(addMonths("2026-12-30", 12)).toBe("2027-12-30");
  });
  it("reads typed time", () => {
    expect(parseClock("9")).toBe("09:00");
    expect(parseClock("930")).toBe("09:30");
    expect(parseClock("18.05")).toBe("18:05");
    expect(parseClock("24:00")).toBeNull();
    expect(parseClock("12:7")).toBeNull();
    expect(shiftClock("23:45", 15)).toBe("00:00");
    expect(shiftClock("00:00", -15)).toBe("23:45");
  });
  it("round-trips local time and rejects broken values", () => {
    expect(toLocalDateTime(fromLocalDateTime("2026-12-30T12:30"))).toBe("2026-12-30T12:30");
    expect(toLocalDateTime("")).toBe("");
    expect(toLocalDateTime("soon")).toBe("");
    expect(validDate("2026-02-30")).toBe(false);
    expect(validDate("2026-02-28")).toBe(true);
  });
});
