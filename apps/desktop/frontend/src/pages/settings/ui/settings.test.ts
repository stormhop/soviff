import { describe, expect, it } from "vitest";
import { DEFAULT_APP_SETTINGS } from "../../../entities/settings/model/settings-store";
import { shortcutConflicts } from "./Shortcuts";
import { searchSettings, sections } from "./settings-navigation";
import {
  changedNames,
  changedProjectNames,
  defaultValue,
} from "./setting-defaults";
import { terminalPanel } from "./TerminalSections";
import { descriptions } from "./SettingRow";

describe("Settings", () => {
  it("lists project changes and excludes inherited and Git-only settings for folders", () => {
    const defaults = { displayName: "Example", badgeColor: "#737373" };
    const project = {
      ...defaults,
      id: "p",
      path: "/repo",
      kind: "git",
      sortOrder: 0,
      addedAt: "",
    };
    expect(changedProjectNames(project, defaults)).toBe("");
    const changed = {
      ...project,
      displayName: "Changed",
      badgeColor: "#123456",
      icon: { type: "text", text: "Q" },
      agentTrust: "denied",
      worktreeBaseRef: "dev",
      branchPrefix: "fix/",
      keepLocalMainUpToDate: false,
      worktreeBasePath: "/trees",
      sharedPaths: ["cache"],
      localSetup: "echo setup",
      localArchive: "echo archive",
      setupRunPolicy: "skip-by-default",
      commandSourcePolicy: "local-only",
      setupAgentStartupPolicy: "start-immediately",
      sparsePresets: { app: ["src"] },
    };
    expect(changedProjectNames(changed, defaults).split("|")).toEqual([
      "Display name",
      "Project icon",
      "Badge color",
      "Agent Folder Trust",
      "Default worktree base",
      "Project branch prefix",
      "Refresh local base",
      "Worktree location",
      "Worktree shared paths",
      "Setup script",
      "Archive script",
      "When to run setup",
      "Command source",
      "Agent startup",
      "Sparse checkout presets",
    ]);
    expect(changedProjectNames({ ...changed, kind: "folder" }, defaults)).toBe(
      "Display name|Project icon|Badge color|Agent Folder Trust",
    );
    expect(
      changedProjectNames(
        { ...project, icon: { type: "image", src: "local" } },
        defaults,
      ),
    ).toBe("Icon image");
    expect(
      changedProjectNames(
        { ...project, icon: { type: "image", source: "gitlab" } },
        defaults,
      ),
    ).toBe("");
  });
  it("finds rows by description and keyword", () => {
    expect(
      searchSettings(sections, "last workspace activity", descriptions)[0]
        .matches,
    ).toEqual(["Inactive for days"]);
    expect(searchSettings(sections, "keyboard")[0].id).toBe("shortcuts");
  });
  it("keeps each moved setting in one section", () => {
    for (const [name, id] of [
      ["App updates", "updates"],
      ["Cloudflare tunnel", "remote"],
      ["Open files in", "input"],
      ["Skip Codex reset confirmation", "accounts"],
      ["Workspace directory", "workspace-cleanup"],
      ["Interface font size", "appearance"],
      ["Chat font size", "chat-ui"],
    ])
      expect(sections.filter(([, , , rows]) => rows.split("|").includes(name)).map(([, section]) => section)).toEqual([id]);
  });
  it("finds and resets the interface and chat font sizes independently", () => {
    expect(defaultValue("Interface font size")).toBe(11);
    expect(defaultValue("Chat font size")).toBe(12);
    expect(changedNames({ ...DEFAULT_APP_SETTINGS, uiFontSize: 12 })).toEqual(new Set(["Interface font size"]));
    expect(changedNames({ ...DEFAULT_APP_SETTINGS, chatFontSize: 13 })).toEqual(new Set(["Chat font size"]));
    expect(searchSettings(sections, "chat font size")[0].matches).toContain("Chat font size");
    expect(searchSettings(sections, "interface font size")[0].matches).toContain("Interface font size");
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
  it("lists changed review, source control and agent settings with their defaults", () => {
    expect(
      changedNames({
        ...DEFAULT_APP_SETTINGS,
        provider: "codex",
        sourceControlGroupOrder: "staged-first",
        hostedReview: { draft: true, open: true, template: false, jiraCasing: "lowercase" },
      }),
    ).toEqual(
      new Set([
        "Source control group order",
        "Draft by default",
        "Open review after creation",
        "Use pull request template",
        "Jira key casing",
        "Default agent",
      ]),
    );
    expect(
      changedNames({ ...DEFAULT_APP_SETTINGS, provider: "codex", automaticAgent: true }).size,
    ).toBe(0);
    expect(defaultValue("Use pull request template")).toBe(true);
    expect(defaultValue("Jira key casing")).toBe("uppercase");
    expect(defaultValue("Default agent")).toBe("");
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
