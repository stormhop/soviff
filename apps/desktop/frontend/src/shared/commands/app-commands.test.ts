// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { createCommandRegistry } from "./registry";
import { commandRegistry, readCommandContext, spaceCommands } from "./app-commands";

const event = (key: string, ctrlKey = false, altKey = false) => ({
  key,
  ctrlKey,
  altKey,
  metaKey: false,
  shiftKey: false,
});

afterEach(() => {
  document.body.replaceChildren();
});

it("binds direct space switching outside inputs without taking terminal shortcuts", () => {
  const state = useSettingsStore.getState();
  useSettingsStore.setState({ settings: { ...state.settings, spaces: [
    { id: "one", name: "One", icon: "code", color: "blue" },
    { id: "two", name: "Two", icon: "code", color: "green" },
  ] } });
  try {
    const context = readCommandContext();
    for (const platform of ["mac", "win"] as const) {
      const mac = platform === "mac";
      const registry = createCommandRegistry([...spaceCommands(platform), commandRegistry.get("jump-1")!]);
      const direct = (digit: string) => registry.matchKeyEvent(event(digit, mac, !mac), context, platform);
      expect(direct("1")?.id).toBe("switch-space-1");
      expect(direct("2")?.id).toBe("switch-space-2");
      expect(direct("3")).toBeUndefined();
      expect(registry.matchKeyEvent({ ...event("1", !mac), metaKey: mac }, context, platform)?.id).toBe("jump-1");
      const input = document.createElement("textarea");
      input.className = "xterm-helper-textarea";
      document.body.append(input);
      input.focus();
      expect(direct("1")).toBeUndefined();
      input.remove();
    }
  } finally {
    useSettingsStore.setState({ settings: state.settings });
  }
});
