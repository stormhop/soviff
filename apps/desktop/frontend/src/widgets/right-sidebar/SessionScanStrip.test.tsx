// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { setLanguagePreference } from "../../shared/i18n/language";
import { SessionScanStrip, type ScanStatus } from "./SessionScanStrip";
import { SessionSort } from "./SessionViewOptions";
import { timeAgo } from "./SessionHistoryRow";

afterEach(() => {
  setLanguagePreference("en");
  cleanup();
});

it("does not crash when scan status has null agents while scanning", () => {
  const status = {
    startedAt: "0001-01-01T00:00:00Z",
    settledAt: "0001-01-01T00:00:00Z",
    agents: null,
  } as unknown as ScanStatus;
  render(<SessionScanStrip status={status} active />);
  expect(screen.getByText(/Scanning/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button"));
  expect(screen.getByRole("list")).toBeTruthy();
});

it("renders antigravity agent scan counts when expanded", () => {
  render(
    <SessionScanStrip
      active={false}
      status={{
        startedAt: "2026-12-05T13:00:00Z",
        settledAt: "2026-12-05T13:00:01Z",
        agents: [
          { agent: "claude", files: 2, read: 2 },
          { agent: "codex", files: 3, read: 3 },
          { agent: "antigravity", files: 5, read: 5 },
        ],
      }}
    />,
  );
  fireEvent.click(screen.getByRole("button"));
  expect(screen.getByText("Antigravity")).toBeTruthy();
  expect(screen.getByText("5 / 5")).toBeTruthy();
});

it("uses natural Russian session pluralization and relative time spacing", () => {
  setLanguagePreference("ru");
  const view = {
    group: "project" as const,
    hideEmpty: false,
    agents: null,
    depth: 250,
    sort: "updated" as const,
    searchSort: "relevance" as const,
  };
  const noop = () => {};
  const cases: [number, string][] = [
    [1, "1 сессия"],
    [2, "2 сессии"],
    [5, "5 сессий"],
    [235, "235 сессий"],
    [264, "264 сессии"],
  ];
  for (const [count, expected] of cases) {
    const { unmount } = render(<SessionSort view={view} update={noop} searching={false} count={count} />);
    expect(screen.getByText(expected)).toBeTruthy();
    unmount();
  }
  const now = Date.parse("2026-12-07T12:00:00Z");
  expect(timeAgo("2026-12-07T11:55:00Z", now)).toBe("5 мин назад");
  expect(timeAgo("2026-12-07T10:00:00Z", now)).toBe("2 ч назад");
  expect(timeAgo("2026-12-04T12:00:00Z", now)).toBe("3 дн. назад");
});
