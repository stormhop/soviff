import { describe, expect, it } from "vitest";
import {
  DEFAULT_APP_SETTINGS,
  resolveAppTheme,
  resolveLightTheme,
} from "../../entities/settings/model/settings-store";

describe("appearance", () => {
  it("uses the system appearance by default", () => {
    expect(DEFAULT_APP_SETTINGS.themeMode).toBe("system");
    expect(DEFAULT_APP_SETTINGS.darkTheme).toBe("catppuccin-mocha");
    expect(resolveLightTheme("system", true)).toBe(true);
    expect(resolveLightTheme("system", false)).toBe(false);
  });

  it("keeps an explicit appearance when the system changes", () => {
    for (const systemLight of [false, true]) {
      expect(resolveLightTheme("light", systemLight)).toBe(true);
      expect(resolveLightTheme("dark", systemLight)).toBe(false);
    }
  });

  it("resolves all three app themes", () => {
    expect(resolveAppTheme("light", "catppuccin-mocha", false)).toBe("light");
    expect(resolveAppTheme("dark", "dark", true)).toBe("dark");
    expect(resolveAppTheme("dark", "catppuccin-mocha", true)).toBe("catppuccin-mocha");
    expect(resolveAppTheme("system", "dark", false)).toBe("dark");
    expect(resolveAppTheme("system", "catppuccin-mocha", false)).toBe("catppuccin-mocha");
    expect(resolveAppTheme("system", "catppuccin-mocha", true)).toBe("light");
  });
});
