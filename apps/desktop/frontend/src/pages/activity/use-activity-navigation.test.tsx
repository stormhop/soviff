// @vitest-environment jsdom
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useActivityNavigation } from "./use-activity-navigation";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("sends the closing presence as text that outlives the page", async () => {
  const request = vi.fn(async (_url: string, _init: RequestInit) => new Response("true"));
  vi.stubGlobal("fetch", request);
  renderHook(() => useActivityNavigation());
  await waitFor(() => expect(request).toHaveBeenCalled());
  request.mockClear();
  window.dispatchEvent(new Event("pagehide"));
  expect(request).toHaveBeenCalledWith("/api/activity/presence", expect.objectContaining({
    keepalive: true,
    body: JSON.stringify({ workspaceId: "", always: false }),
  }));
});
