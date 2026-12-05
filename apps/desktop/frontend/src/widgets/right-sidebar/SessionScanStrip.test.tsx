// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { SessionScanStrip, type ScanStatus } from "./SessionScanStrip";

afterEach(cleanup);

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
