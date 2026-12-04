import * as client from "../../shared/api/client";
import * as tabs from "../right-sidebar/tabs";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { describe, expect, it, vi } from "vitest";
import { address, localAddress, routeLink } from "./navigation";

describe("browser addresses", () => {
  it("recognizes loopback addresses with ports", () => {
    for (const host of ["localhost", "127.0.0.1", "[::1]"])
      expect(localAddress(address(host + ":5173/notes", "Google"))).toBe(true);
    expect(
      localAddress(address("https://localhost.example.org", "Google")),
    ).toBe(false);
  });
  it("sends searches to the configured engine", () => {
    expect(address("color space", "DuckDuckGo").href).toBe(
      "https://duckduckgo.com/?q=color+space",
    );
    expect(address("example.org/docs", "Google").href).toBe(
      "https://example.org/docs",
    );
    expect(() => address("javascript:alert(1)", "Google")).toThrow();
  });
});

it("routes chat and terminal links according to the localhost preference", async () => {
  const system = vi.spyOn(client, "api").mockResolvedValue(true);
  const tab = vi.spyOn(tabs, "openSidebarTab").mockResolvedValue(undefined);
  const original = useSettingsStore.getState().settings;
  try {
    await routeLink("ws", "http://localhost:5173/");
    expect(tab).toHaveBeenCalledOnce();
    await routeLink("ws", "https://example.org/");
    expect(system).toHaveBeenCalledWith("terminal/open-link", {
      text: "https://example.org/",
    });
    useSettingsStore.setState({
      settings: { ...original, browserRouting: "system" },
    });
    await routeLink("ws", "http://localhost:5173/");
    expect(system).toHaveBeenLastCalledWith("terminal/open-link", {
      text: "http://localhost:5173/",
    });
  } finally {
    useSettingsStore.setState({ settings: original });
    vi.restoreAllMocks();
  }
});
