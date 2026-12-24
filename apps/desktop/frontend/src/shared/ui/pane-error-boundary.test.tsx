// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PaneErrorBoundary } from "./pane-error-boundary";

vi.mock("../api/client", () => ({ api: vi.fn(async () => true) }));
afterEach(cleanup);

it("keeps the rest of the window alive and recovers on retry", () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  let broken = true;
  const Panel = () => {
    if (broken) throw new Error("Bad diff");
    return <p>Panel content</p>;
  };
  render(<><p>Sidebar</p><PaneErrorBoundary><Panel /></PaneErrorBoundary></>);
  expect(screen.getByText("Sidebar")).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toContain("Bad diff");
  broken = false;
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(screen.getByText("Panel content")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
  log.mockRestore();
});
