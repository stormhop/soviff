// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { RefreshButton } from "./refresh-icon";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("keeps a quick refresh visible and blocks duplicate clicks", async () => {
  vi.useFakeTimers();
  const action = vi.fn();
  render(<RefreshButton onRefresh={action}>Refresh</RefreshButton>);
  const button = screen.getByRole("button") as HTMLButtonElement;
  fireEvent.click(button);
  await act(() => vi.advanceTimersByTimeAsync(499));
  expect(button.disabled).toBe(true);
  expect(button.getAttribute("aria-busy")).toBe("true");
  expect(button.querySelector("svg.animate-spin")).toBeTruthy();
  fireEvent.click(button);
  expect(action).toHaveBeenCalledOnce();
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(button.disabled).toBe(false);
  expect(button.getAttribute("aria-busy")).toBe("false");
  expect(button.querySelector("svg.animate-spin")).toBeNull();
});

it("waits for the entire refresh and respects external loading", async () => {
  vi.useFakeTimers();
  let finish!: () => void;
  const action = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const control = (pending: boolean) => (
    <RefreshButton pending={pending} onRefresh={action} aria-label="Refresh" />
  );
  const { rerender } = render(control(true));
  const button = screen.getByRole("button") as HTMLButtonElement;
  fireEvent.click(button);
  expect(action).not.toHaveBeenCalled();
  rerender(control(false));
  fireEvent.click(button);
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(button.disabled).toBe(true);
  expect(button.querySelector("svg.animate-spin")).toBeTruthy();
  await act(async () => finish());
  expect(button.disabled).toBe(false);
});
