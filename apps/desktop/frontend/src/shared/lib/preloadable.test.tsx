// @vitest-environment jsdom
import { Suspense } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { preloadable } from "./preloadable";

afterEach(cleanup);

it("shares pending loads and renders a prepared view without showing the fallback", async () => {
  const load = vi.fn(async () => ({
    default: ({ title }: { title: string }) => <h1>{title}</h1>,
  }));
  const View = preloadable(load);
  expect(load).not.toHaveBeenCalled();
  await Promise.all([View.preload(), View.preload()]);
  expect(load).toHaveBeenCalledTimes(1);
  render(<Suspense fallback="Loading"><View title="General" /></Suspense>);
  expect(screen.getByRole("heading").textContent).toBe("General");
  expect(screen.queryByText("Loading")).toBeNull();
});

it("retries a failed preload when the view is opened", async () => {
  const load = vi.fn(async () => ({ default: () => <h1>General</h1> }))
    .mockRejectedValueOnce(new Error("unavailable"));
  const View = preloadable(load);
  await expect(View.preload()).rejects.toThrow("unavailable");
  render(<Suspense fallback="Loading"><View /></Suspense>);
  expect((await screen.findByRole("heading")).textContent).toBe("General");
  expect(load).toHaveBeenCalledTimes(2);
});
