// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it } from "vitest";
import { version } from "../../../package.json";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { useRouterStore } from "../../shared/router/hash-router";
import { useAppUpdateStore } from "./update-store";
import { loadWhatsNew, setWhatsNewOpen, WHATS_NEW_KEY } from "./whats-new";
import { WhatsNewDialog } from "./WhatsNewDialog";

const start = (installed: string, done: boolean) => {
  useAppUpdateStore.setState({ appInfo: { version: installed, os: "darwin", arch: "arm64", packaged: true } });
  useSettingsStore.setState((s) => ({ loaded: true, settings: { ...s.settings, onboarding: { step: 0, done, completed: [] } } }));
  return render(<WhatsNewDialog />);
};

beforeEach(() => localStorage.removeItem(WHATS_NEW_KEY));
afterEach(() => {
  cleanup();
  act(() => setWhatsNewOpen(false));
  useAppUpdateStore.setState({ appInfo: null });
});

it("has notes for this version in both languages with the same structure", async () => {
  const shape = (text: string) => text.split("\n").filter(Boolean).map((line) => line.split(" ")[0]);
  const [en, ru] = await Promise.all([loadWhatsNew("en"), loadWhatsNew("ru")]);
  expect(shape(en)).toContain("###");
  expect(shape(ru)).toEqual(shape(en));
});

it("opens once after an update", async () => {
  start(version, true);
  await screen.findByRole("dialog", { name: "What's new in Soviff " + version });
  expect(screen.getByRole("heading", { name: "Fixed" })).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Got it" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  cleanup();
  start(version, true);
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("opens when an earlier version was seen", async () => {
  localStorage.setItem(WHATS_NEW_KEY, "0.0.9");
  start(version, false);
  expect(await screen.findByRole("dialog")).toBeTruthy();
});

it("closes settings that reopened after an update", () => {
  useRouterStore.setState({ route: { screen: "settings", settingsSection: "general" }, previousRoute: { screen: "workspaces", workspaceId: "w" } });
  start(version, true);
  expect(useRouterStore.getState().route).toEqual({ screen: "workspaces", workspaceId: "w" });
  cleanup();
  useRouterStore.setState({ route: { screen: "settings", settingsSection: "general" } });
  start(version, true);
  expect(useRouterStore.getState().route.screen).toBe("settings");
});

it("stays closed on a first launch and in a build from source", () => {
  start(version, false);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(localStorage.getItem(WHATS_NEW_KEY)).toBe(version);
  cleanup();
  localStorage.removeItem(WHATS_NEW_KEY);
  start("dev", true);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(localStorage.getItem(WHATS_NEW_KEY)).toBeNull();
});
