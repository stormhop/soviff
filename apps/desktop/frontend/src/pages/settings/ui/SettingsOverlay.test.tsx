// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useRouterStore } from "../../../shared/router/hash-router";
import { SettingsOverlay } from "./SettingsOverlay";

const page = vi.hoisted(() => ({ loads: 0 }));
vi.mock("./SettingsPage", () => {
  page.loads++;
  return { default: () => <h1>Settings page</h1> };
});

beforeEach(() => {
  vi.useFakeTimers();
  useRouterStore.setState({ route: { screen: "welcome" } });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("loads settings in the background before they are opened", async () => {
  render(<SettingsOverlay />);
  expect(page.loads).toBe(0);
  await act(() => vi.advanceTimersByTimeAsync(1000));
  await act(() => vi.dynamicImportSettled());
  expect(page.loads).toBe(1);
  expect(screen.queryByRole("heading")).toBeNull();
  act(() => useRouterStore.setState({ route: { screen: "settings", settingsSection: "general" } }));
  expect(screen.getByRole("heading", { name: "Settings page" })).toBeTruthy();
});
