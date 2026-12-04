import { describe, expect, it } from "vitest";
import { DEFAULT_APP_SETTINGS } from "../../../entities/settings/model/settings-store";
import { shortcutConflicts } from "./Shortcuts";
import { searchSettings, sections } from "./settings-navigation";
import { descriptions } from "./SettingRow";

describe("Settings", () => {
  it("finds rows by description and keyword", () => {
    expect(
      searchSettings(sections, "last workspace activity", descriptions)[0]
        .matches,
    ).toEqual(["Inactive for days"]);
    expect(searchSettings(sections, "keyboard")[0].id).toBe("shortcuts");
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
      cleanupMerged: false,
      generatedChatTitles: false,
      agentWorkspaceTrustEnabled: true,
    });
  });
});
