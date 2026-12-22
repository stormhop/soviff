import { describe, expect, it } from "vitest";
import {
  DEFAULT_APP_SETTINGS,
  resolveAppTheme,
  resolveLightTheme,
} from "../../entities/settings/model/settings-store";

describe("appearance", () => {
  it("uses the system appearance by default", () => {
    expect(DEFAULT_APP_SETTINGS.themeMode).toBe("system");
    expect(DEFAULT_APP_SETTINGS.darkTheme).toBe("dark");
    expect(resolveLightTheme("system", true)).toBe(true);
    expect(resolveLightTheme("system", false)).toBe(false);
  });

  it("keeps an explicit appearance when the system changes", () => {
    for (const systemLight of [false, true]) {
      expect(resolveLightTheme("light", systemLight)).toBe(true);
      expect(resolveLightTheme("dark", systemLight)).toBe(false);
    }
  });

  it("resolves the picked theme for the active scheme", () => {
    expect(resolveAppTheme("light", "github-light", "nord", false)).toBe("github-light");
    expect(resolveAppTheme("dark", "github-light", "nord", true)).toBe("nord");
    expect(resolveAppTheme("system", "flexoki-paper", "one-dark", true)).toBe("flexoki-paper");
    expect(resolveAppTheme("system", "flexoki-paper", "one-dark", false)).toBe("one-dark");
    expect(resolveAppTheme("light", "nord", "dark", true)).toBe("light");
    expect(resolveAppTheme("dark", "light", "unknown", true)).toBe("dark");
  });
});
