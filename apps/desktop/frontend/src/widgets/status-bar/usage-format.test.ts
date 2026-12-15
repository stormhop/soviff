import { describe, expect, it } from "vitest";
import { availableWindows, footerWindows, headerQuotas, localizeQuotaLabel, mostLimitedWindow, quotaGroups, quotaKey, quotaPace } from "./usage-format";

const start = Date.UTC(2026, 11, 11);
const hour = 3600000;
const window = { windowDurationMins: 300, resetsAt: (start + 5 * hour) / 1000, usedPercent: 50 };

it("summarizes the lowest valid remaining limit without changing the saved provider order", () => {
  const weekly = { ...window, windowDurationMins: 10080, usedPercent: 88 };
  const current = [window, weekly, { ...window, usedPercent: 100, resetsAt: start / 1000 }];
  const windows = availableWindows(current, start);
  expect(windows).toEqual([window, weekly]);
  expect(mostLimitedWindow(windows)).toBe(weekly);
  expect(availableWindows([{ ...window, usedPercent: 99 }, weekly], start)[0].windowDurationMins).toBe(300);
  expect(current[0]).toBe(window);
  expect(availableWindows(null, start)).toEqual([]);
  expect(availableWindows([{ ...window, usedPercent: NaN }, { ...window, usedPercent: 110 }], start)).toEqual([]);
  const undated = { ...window, usedPercent: 100, resetsAt: 0 };
  expect(availableWindows([undated], start)).toEqual([undated]);
});

it("keeps the active provider and a pinned or most limited quota in provider order", () => {
  const rows = [8, 74, 98, 12, 32].map((used, i) => ({ id: String(i), used }));
  expect(headerQuotas(rows, "4")).toEqual({ primary: rows[4], visible: [rows[1], rows[2], rows[4]] });
  expect(headerQuotas(rows)).toEqual({ primary: rows[2], visible: [rows[1], rows[2], rows[4]] });
  const pinned = { ...rows[0], choice: window };
  expect(headerQuotas([pinned, ...rows.slice(1)], "4").visible).toEqual([pinned, rows[2], rows[4]]);
  expect(headerQuotas([pinned]).visible).toEqual([pinned]);
  expect(headerQuotas([]).visible).toEqual([]);
});

it("uses the chosen header order independently of activity and skips unavailable data", () => {
  const rows = [8, 74, 98].map((used, i) => ({ id: String(i), used }));
  expect(headerQuotas(rows, "2", ["1", "0", "2"])).toEqual({ primary: rows[1], visible: [rows[1], rows[0], rows[2]] });
  expect(headerQuotas(rows, "2", ["0"]).visible).toEqual([rows[0]]);
  expect(headerQuotas(rows, "2", ["missing", "0"]).primary).toBe(rows[0]);
  expect(headerQuotas(rows, "2", ["missing"]).visible).toEqual([]);
});

it("shortens provider groups only where the labels stay distinct", () => {
  const groups = ["Gemini models", "Claude and GPT models", "Gemini", "Gemini models"];
  const rows = quotaGroups(groups.map((group) => ({ ...window, group })));
  expect(rows.map((row) => row.label)).toEqual([
    "Gemini models",
    "Claude/GPT",
    "Gemini",
  ]);
  expect(rows[0].windows).toHaveLength(2);
});

it("keeps original provider labels in English and preserves unknown model names", () => {
  for (const label of ["Gemini Models · Five Hour Limit", "Claude and GPT models · Weekly Limit", "New model · Burst"]) {
    expect(localizeQuotaLabel(label)).toBe(label);
  }
});

it("keeps a pinned limit across refreshes and distinguishes model families and periods", () => {
  const gemini = { ...window, group: "Gemini", windowName: "5h" };
  expect(quotaKey(gemini)).toBe(quotaKey({ ...gemini, usedPercent: 0, resetsAt: start / 1000 }));
  expect(quotaKey(gemini)).not.toBe(quotaKey({ ...gemini, group: "Other" }));
  expect(quotaKey(gemini)).not.toBe(quotaKey({ ...gemini, windowDurationMins: 10080 }));
  expect(quotaKey(window)).not.toBe(quotaKey({ ...window, label: "Fable" }));
});

describe("quota pace", () => {
  it("uses the time of the sample to estimate exhaustion", () => {
    expect(quotaPace(window, start + hour, start + 1.5 * hour)).toEqual({
      elapsed: 20,
      exhaustion: start + 2 * hour,
    });
  });

  it("omits a forecast for sustainable usage and expired or undated samples", () => {
    expect(quotaPace(window, start + 3 * hour, start + 3 * hour)?.exhaustion).toBeNull();
    expect(quotaPace(window, start + hour, start + 5 * hour)).toBeNull();
    expect(quotaPace(window, undefined, start + hour)).toBeNull();
    expect(quotaPace(window, start - hour, start + hour)).toBeNull();
  });
});

it("shows the most used five-hour and weekly buckets, preserving a standalone daily quota", () => {
  const weekly = { ...window, windowDurationMins: 10080 };
  const daily = { ...window, windowDurationMins: 1440 };
  expect(footerWindows([daily, weekly, { ...window, usedPercent: 10 }, window])).toEqual([window, weekly]);
  expect(footerWindows([daily])).toEqual([daily]);
});
