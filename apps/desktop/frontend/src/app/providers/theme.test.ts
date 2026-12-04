import { describe, expect, it } from "vitest";
import { DEFAULT_APP_SETTINGS, resolveLightTheme } from "../../entities/settings/model/settings-store";

describe("appearance", () => {
  it("uses the system appearance by default", () => {
    expect(DEFAULT_APP_SETTINGS.themeMode).toBe("system");
    expect(resolveLightTheme("system", true)).toBe(true);
    expect(resolveLightTheme("system", false)).toBe(false);
  });

  it("keeps an explicit appearance when the system changes", () => {
    for (const systemLight of [false, true]) {
      expect(resolveLightTheme("light", systemLight)).toBe(true);
      expect(resolveLightTheme("dark", systemLight)).toBe(false);
    }
  });
});
