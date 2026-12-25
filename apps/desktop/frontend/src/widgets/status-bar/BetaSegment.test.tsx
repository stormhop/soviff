// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => vi.fn().mockResolvedValue(true));
vi.mock("../../shared/api/client", () => ({ api }));

import { useAppUpdateStore } from "../../features/app-update/update-store";
import { setWhatsNewOpen, useWhatsNew } from "../../features/app-update/whats-new";
import { openExternalLinks } from "../../shared/lib/external-links";
import { BetaSegment } from "./BetaSegment";

const show = (version: string) => {
  act(() => useAppUpdateStore.setState({ appInfo: { version, os: "darwin", arch: "arm64", packaged: true } }));
  return render(<BetaSegment />);
};

afterEach(() => {
  cleanup();
  api.mockClear();
  setWhatsNewOpen(false);
  useAppUpdateStore.setState({ appInfo: null });
});

it("links the beta mark to the bug form and opens the release notes", async () => {
  show("0.1.0");
  await userEvent.click(screen.getByRole("button", { name: "Beta version 0.1.0" }));
  expect(screen.getByRole("menuitem", { name: "Report a problem" }).getAttribute("href")).toContain("version=0.1.0");
  await userEvent.click(screen.getByRole("menuitem", { name: "What's new" }));
  expect(useWhatsNew.getState().open).toBe(true);
});

it.each([
  ["Report a problem", "/issues/new?template=bug_report.yml"],
])("opens %s in the system browser from the app window", async (name, path) => {
  window.addEventListener("click", openExternalLinks);
  try {
    show("0.1.0");
    await userEvent.click(screen.getByRole("button", { name: "Beta version 0.1.0" }));
    await userEvent.click(screen.getByRole("menuitem", { name }));
    expect(api).toHaveBeenCalledExactlyOnceWith("terminal/open-link", { text: expect.stringContaining(path) });
  } finally {
    window.removeEventListener("click", openExternalLinks);
  }
});

it("shows the beta mark in a build from source", () => {
  show("dev");
  expect(screen.getByRole("button", { name: /^Beta version 0\.\d+\.\d+-dev$/ })).toBeTruthy();
});

it.each(["1.0.0", "10.2.0"])("shows no beta mark in %s", (version) => {
  show(version);
  expect(screen.queryByRole("button")).toBeNull();
});
