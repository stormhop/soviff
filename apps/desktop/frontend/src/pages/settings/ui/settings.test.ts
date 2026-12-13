import { describe, expect, it } from "vitest";
import { DEFAULT_APP_SETTINGS } from "../../../entities/settings/model/settings-store";
import { shortcutConflicts } from "./Shortcuts";
import { searchSettings, sections } from "./settings-navigation";
import { changedNames, defaultValue } from "./setting-defaults";
import { terminalPanel } from "./TerminalSections";
import { descriptions } from "./SettingRow";

describe("Settings", () => {
  it("finds rows by description and keyword", () => {
    expect(
      searchSettings(sections, "last workspace activity", descriptions)[0]
        .matches,
    ).toEqual(["Inactive for days"]);
    expect(searchSettings(sections, "keyboard")[0].id).toBe("shortcuts");
  });
  it("keeps terminal colors and app themes independent when resetting values", () => {
    expect(changedNames(DEFAULT_APP_SETTINGS).size).toBe(0);
    expect(defaultValue("Dark theme")).toBe(
      DEFAULT_APP_SETTINGS.terminalDarkTheme,
    );
    expect(
      changedNames({
        ...DEFAULT_APP_SETTINGS,
        darkTheme: "catppuccin-mocha",
        hiddenStatusSegments: ["ports"],
      }),
    ).toEqual(new Set(["Theme", "Ports"]));
    expect(
      changedNames({ ...DEFAULT_APP_SETTINGS, terminalDarkTheme: "custom" }),
    ).toEqual(new Set(["Dark theme"]));
  });
  it("opens the right terminal panel for search results and old links", () => {
    expect(searchSettings(sections, "terminal font size")[0].matches).toContain(
      "Font size",
    );
    expect(terminalPanel("font-size")).toBe("appearance");
    expect(terminalPanel("add-command")).toBe("commands");
    expect(terminalPanel("gpu-acceleration")).toBe("rendering");
    expect(terminalPanel("option-as-alt")).toBe("interaction");
  });
  it("detects conflicts across alternate keys", () => {
    expect(
      shortcutConflicts([
        {
          id: "first",
          keys: [
            ["mod", "X"],
            ["mod", "shift", "A"],
          ],
        },
        { id: "second", keys: [["shift", "mod", "a"]] },
      ]),
    ).toEqual(new Set(["first", "second"]));
  });
  it("starts with the server defaults until preferences load", () => {
    expect(DEFAULT_APP_SETTINGS).toMatchObject({
      themeMode: "system",
      agentPermissionDefault: "full-access",
      cleanupInactiveDays: 30,
      generatedChatTitles: true,
      agentWorkspaceTrustEnabled: true,
    });
  });
});
