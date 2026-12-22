// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => vi.fn());
const copyText = vi.hoisted(() => vi.fn());
vi.mock("../shared/api/client", () => ({ api }));
vi.mock("../shared/lib/clipboard", () => ({ copyText }));

import { AppErrorBoundary } from "./AppErrorBoundary";

function Broken(): never {
  throw new Error("Broken view");
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  api.mockImplementation(async (route: string) =>
    route === "app/info" ? { version: "0.1.0", os: "darwin", arch: "arm64" } : true);
  copyText.mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("replaces a crashed app with recovery actions and logs the error", async () => {
  render(<AppErrorBoundary><Broken /></AppErrorBoundary>);
  expect(screen.getByRole("alert").textContent).toContain("Soviff ran into a problem");
  expect(screen.getByRole("button", { name: "Reload" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Open Home" })).toBeTruthy();
  const logged = api.mock.calls.filter(([route]) => route === "app/log-error");
  expect(logged).toHaveLength(1);
  expect(logged[0][1].text).toContain("Broken view");
  await waitFor(() => expect(screen.getByRole("link", { name: "Report a problem" }).getAttribute("href")).toContain("version=0.1.0"));
  fireEvent.click(screen.getByRole("button", { name: "Copy error" }));
  await screen.findByText("Error copied");
  expect(copyText.mock.calls[0][0]).toContain("Soviff 0.1.0\nError: Broken view");
});

it("leaves a working app alone", () => {
  render(<AppErrorBoundary><p>Ready</p></AppErrorBoundary>);
  expect(screen.getByText("Ready")).toBeTruthy();
});
