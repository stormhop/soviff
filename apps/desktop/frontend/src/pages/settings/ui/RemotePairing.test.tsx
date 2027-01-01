// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { RemotePairing } from "./RemotePairing";

const base = {
  client: "",
  origin: "",
  state: "starting",
  managed: true,
  pairable: false,
  projects: [{ id: "@app", name: "" }],
  invite: null,
  devices: [],
};
const ready = {
  ...base,
  client: "https://one.trycloudflare.com",
  origin: "https://one.trycloudflare.com",
  state: "ready",
  pairable: true,
};

function serve(answer: (action: string) => object | null) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      const body = answer(JSON.parse(String(init.body)).action);
      return { ok: !!body, json: async () => body };
    }),
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const settle = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

test("waits with a spinner until the tunnel can issue a QR code", async () => {
  vi.useFakeTimers();
  let panel: object = base;
  serve(() => panel);
  render(<RemotePairing />);
  await settle();
  expect(screen.getByRole("status").querySelector(".animate-spin")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Show QR code" })).toBeNull();
  panel = ready;
  await settle(1000);
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.getByRole("button", { name: "Show QR code" })).toBeTruthy();
});

test("drops a failed request once the tunnel is being checked again", async () => {
  vi.useFakeTimers();
  let panel: object = ready;
  serve((action) => (action === "issue" ? null : panel));
  render(<RemotePairing />);
  await settle();
  fireEvent.click(screen.getByRole("button", { name: "Show QR code" }));
  await settle();
  expect(screen.getByRole("alert")).toBeTruthy();
  panel = { ...ready, state: "lost", pairable: false };
  await settle(5000);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByRole("status")).toBeTruthy();
});
