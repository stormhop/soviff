import { speechLanguages, useMicrophoneOptions } from "../../../features/voice-input/VoiceSettings";
import { osPlatform } from "../../../app/platform";
import { settingLabels, statusSegments } from "./setting-defaults";
import {
  ThemeChoices,
  StatusPreview,
  StatusBarProviders,
  EditorPreview,
  ChatPreview,
} from "./SettingsPreviews";
import { msg } from "../../../shared/i18n/use-translate";
import { lazy, Suspense, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { RefreshIcon, useRefresh } from "@/components/ui/refresh-icon";
import { OnboardingChecklist } from "../../onboarding/Onboarding";
import { openCleanup } from "../../../features/workspace-cleanup/cleanup";
import { ReviewSettings } from "../../tasks/TrackerSettings";
import { validateTerminalColors } from "../../../widgets/terminal-pane/appearance";
import { SessionSettings } from "../../../widgets/terminal-pane/SessionSettings";
import { QuickCommandSettings } from "../../../widgets/terminal-pane/QuickCommands";
import { Button } from "../../../shared/ui/button";
import { confirmAction } from "../../../shared/ui/confirm-dialog";
import { Switch } from "../../../shared/ui/switch";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { api } from "../../../shared/api/client";
import { TerminalSections } from "./TerminalSections";
import { SettingRow } from "./SettingRow";
import { SettingsFileButton } from "./SettingsFileButton";
import { SettingsGroup } from "./SettingsGroup";
import { SettingsSegmentedControl } from "./SettingsSegmentedControl";
import { Shortcuts } from "./Shortcuts";
import { NotificationPreferences } from "./NotificationPreferences";
import { DeveloperPermissionsPane } from "./DeveloperPermissionsPane";
import { RemotePairing } from "./RemotePairing";
import { AppUpdatesSection } from "./AppUpdatesSection";
import { useAppUpdateStore } from "../../../features/app-update/update-store";
import { problemReportUrl } from "../../../shared/lib/problem-report";
import { TeamsSettings } from "./TeamsSettings";
import { useRouterStore } from "../../../shared/router/hash-router";

const OrchestrationCoverage = lazy(() =>
  import("./OrchestrationCoverage").then((m) => ({
    default: m.OrchestrationCoverage,
  })),
);
const ProviderAccounts = lazy(() =>
  import("./ProviderAccounts").then((m) => ({ default: m.ProviderAccounts })),
);

const TerminalPreview = lazy(() =>
  import("./TerminalPreview").then((m) => ({ default: m.TerminalPreview })),
);

type CLI = { path: string; installed: boolean; inPath: boolean };
type RowOptions = Pick<
  React.ComponentProps<typeof SettingRow>,
  | "options"
  | "detail"
  | "segmented"
  | "path"
  | "number"
  | "disabled"
  | "multiline"
  | "placeholder"
>;

const linkClickOptions = [
  ["actions", "Actions"],
  ["open", "Open URL"],
  ["none", "Leave to terminal"],
];

const diffLayouts = [
  ["unified", "Unified"],
  ["split", "Split"],
];
export function GlobalSections({
  tab,
  target,
  provider,
}: {
  tab: string;
  target?: string;
  provider?: string;
}) {
  const s = useSettingsStore((state) => state.settings);
  const update = useSettingsStore((state) => state.updateSettings);
  const microphones = useMicrophoneOptions();
  const [message, setMessage] = useState("");
  const appInfo = useAppUpdateStore((state) => state.appInfo);
  const cli = useQuery({
    queryKey: ["settings-cli"],
    queryFn: () => api<CLI>("settings/cli"),
    enabled: tab === "general",
  });
  const registerCLI = useMutation({
    mutationFn: (enabled: boolean) =>
      api("settings/cli/" + (enabled ? "register" : "remove")),
    onSuccess: () => cli.refetch(),
  });
  const { refresh, refreshing } = useRefresh(
    () => cli.refetch(),
    cli.isFetching,
  );
  const action = useMutation({
    mutationFn: (run: () => Promise<void>) => run(),
    onMutate: () => setMessage(""),
  });

  function row(key: keyof typeof settingLabels, controls: RowOptions = {}) {
    const value = s[key];
    return (
      <SettingRow
        key={key}
        name={settingLabels[key]}
        value={typeof value === "boolean" ? value : String(value ?? "")}
        {...controls}
        onSave={(v) => {
          if (key === "terminalDarkColors" || key === "terminalLightColors") {
            return update({ [key]: validateTerminalColors(v) });
          }
          return update({
            [key]:
              typeof value === "boolean"
                ? v === "true"
                : typeof value === "number"
                  ? Number(v)
                  : v,
          });
        }}
      />
    );
  }

  function runButton(label: string, run: () => Promise<void>) {
    return (
      <Button
        variant="outline"
        size="sm"
        disabled={action.isPending}
        onClick={() => action.mutate(run)}
      >
        {label}
      </Button>
    );
  }

  const feedback = action.error ? (
    <p role="alert" className="text-sm text-destructive">
      {action.error.message}
    </p>
  ) : message ? (
    <p role="status" className="text-sm text-muted-foreground">
      {message}
    </p>
  ) : null;

  async function importTheme(name: string, text?: string) {
    const dark =
      s.terminalTheme === "dark" ||
      (s.terminalTheme !== "light" &&
        document.documentElement.classList.contains("dark"));
    const patch: Partial<typeof s> = {};
    let colors: Record<string, string> | null;
    if (name === "ghostty") {
      type Style = Pick<typeof s, "terminalFont" | "terminalSize" | "terminalCursor" | "terminalBlink" | "terminalCursorOpacity">;
      const theme = await api<{ colors: typeof colors; style: Partial<Style> }>("terminal/import-theme", {
        name, action: "appearance", mode: dark ? "dark" : "light",
      }).catch(() => {
        throw new Error(msg("Could not read the Ghostty theme, font or cursor settings."));
      });
      colors = theme.colors;
      if (Object.keys(theme.style).length) {
        const applyStyle = () => Object.assign(patch, theme.style);
        const confirmed = await confirmAction({
          title: msg("Import Ghostty settings?"),
          description: colors
            ? msg("This will replace the colors of the active terminal theme.")
            : msg("No colors found. Import the available font and cursor settings?"),
          option: colors ? { label: msg("Also import font and cursor settings"), onConfirm: applyStyle } : undefined,
          confirmLabel: msg("Import"),
        });
        if (!confirmed) return;
        if (!colors) applyStyle();
      }
    } else {
      colors = await api<Record<string, string>>("terminal/import-theme", { name, text }).catch(() => {
        throw new Error(msg("No supported terminal colors found in this file."));
      });
    }
    if (colors) patch[dark ? "terminalDarkColors" : "terminalLightColors"] = validateTerminalColors(JSON.stringify(colors));
    if (!(await update(patch))) {
      throw new Error(msg("Could not save terminal colors"));
    }
    setMessage(colors ? msg("Theme imported") : msg("Terminal settings imported"));
  }

  switch (tab) {
    case "general":
      return (
        <>
          <SettingsGroup title={msg("Interface")}>
            {row("uiLanguage", {
              options: [
                ["system", "System language"],
                ["en", "English"],
                ["ru", "Русский"],
              ],
            })}
          </SettingsGroup>
          <SettingsGroup title={msg("Tabs")}>
            {row("editorPreviewTabsEnabled")}
            {row("ctrlTabOrderMode", {
              options: [
                ["mru", "Recently used order"],
                ["visual", "Tab bar order"],
              ],
              segmented: true,
            })}
            {row("confirmClosePinnedTab", { detail: "" })}
            {row("askBeforeClosingRunningTerminals", { detail: "" })}
          </SettingsGroup>
          <SettingsGroup title={msg(osPlatform === "win" ? "On this PC" : "On this Mac")}>
            {osPlatform === "win" && (
              <SettingRow
                name="Use system title bar"
                detail={msg("Takes effect after restarting Soviff.")}
                value={s.frameMode === "system"}
                onSave={(value) => update({ frameMode: value === "true" ? "system" : "csd" })}
              />
            )}
            {row("keepComputerAwake", {
              options: [
                ["on", "On"],
                ["agent", "While agents work"],
                ["off", "Off"],
              ],
            })}
            <SettingRow
              name="Soviff CLI"
              detail={
                cli.data
                  ? cli.data.path +
                    (cli.data.inPath
                      ? ""
                      : msg(" · Add its directory to your shell PATH"))
                  : cli.isError
                    ? msg("CLI status unavailable")
                    : msg("Checking CLI registration…")
              }
            >
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={msg("Refresh CLI status")}
                aria-busy={refreshing}
                disabled={refreshing || registerCLI.isPending}
                onClick={() => void refresh()}
              >
                <RefreshIcon busy={refreshing} />
              </Button>
              <Switch
                aria-label={msg("Soviff CLI")}
                checked={cli.data?.installed ?? false}
                disabled={!cli.data || registerCLI.isPending}
                onCheckedChange={(enabled) => registerCLI.mutate(enabled)}
              />
            </SettingRow>
          </SettingsGroup>
          {feedback}
          {(registerCLI.error || cli.error) && (
            <p role="alert" className="text-sm text-destructive">
              {String(registerCLI.error || cli.error)}
            </p>
          )}
        </>
      );
    case "updates":
      return <AppUpdatesSection />;
    case "remote":
      return <RemotePairing />;
    case "maintenance":
      return (
        <>
          <SettingsGroup title={msg("Diagnostics")}>
            <SettingRow
              name="Rebuild search index"
              detail={msg("Rebuild the search index for chat messages.")}
            >
              {runButton(msg("Rebuild"), async () => {
                await api("sessions/rebuild");
                setMessage(msg("Search index rebuilt"));
              })}
            </SettingRow>
            <SettingRow
              name="Export diagnostics"
              detail={msg(
                "Download the app, system and agent versions with the latest app log. Home folder paths and access tokens are removed.",
              )}
            >
              {runButton(msg("Export"), async () => {
                const data = await api("settings/diagnostics");
                const href = URL.createObjectURL(
                  new Blob([JSON.stringify(data, null, 2)], {
                    type: "application/json",
                  }),
                );
                const link = document.createElement("a");
                link.href = href;
                link.download = "soviff-diagnostics.json";
                link.click();
                setTimeout(() => URL.revokeObjectURL(href), 1000);
              })}
            </SettingRow>
            <SettingRow
              name="Report a problem"
              detail={msg("Open a bug report on GitHub with the app version and platform filled in.")}
            >
              <Button variant="outline" size="sm" asChild>
                <a href={problemReportUrl(appInfo ?? undefined)} target="_blank" rel="noreferrer">{msg("Report")}</a>
              </Button>
            </SettingRow>
          </SettingsGroup>
          {feedback}
          <GlobalSections tab="onboarding" />
        </>
      );
    case "appearance":
      return (
        <>
          <SettingsGroup title={msg("Interface")}>
            {row("uiFontSize", {
              number: { min: 10, max: 14, unit: "px" },
            })}
          </SettingsGroup>
          <ThemeChoices />
          <SettingsGroup title={msg("Status bar")} id="status-bar" action={<span className="text-xs text-muted-foreground">{msg("Sample")}</span>}>
            <StatusPreview />
            <StatusBarProviders />
            <SettingRow
              name="Usage format"
              value={s.usageRemaining ? "remaining" : "used"}
              options={[
                ["used", "% used"],
                ["remaining", "% remaining"],
              ]}
              segmented
              onSave={(v) => update({ usageRemaining: v === "remaining" })}
            />
            <SettingRow
              name="Usage detail"
              value={s.usageDetailed ? "detailed" : "compact"}
              options={[
                ["compact", "Compact"],
                ["detailed", "Detailed"],
              ]}
              segmented
              onSave={(v) => update({ usageDetailed: v === "detailed" })}
            />
            {Object.entries(statusSegments).map(([id, name]) => (
              <SettingRow
                key={id}
                name={name}
                value={!s.hiddenStatusSegments?.includes(id)}
                onSave={(value) => {
                  const hidden = (
                    useSettingsStore.getState().settings.hiddenStatusSegments ||
                    []
                  ).filter((key) => key !== id);
                  return update({
                    hiddenStatusSegments:
                      value === "true" ? hidden : [...hidden, id],
                  });
                }}
              />
            ))}
          </SettingsGroup>
        </>
      );
    case "input":
      return (
        <>
          <EditorPreview />
          <SettingsGroup title={msg("Files")}>
            {row("defaultEditor", {
              options: [
                ["goland", "GoLand"],
                ["vscode", "VS Code"],
                ["cursor", "Cursor"],
                ["zed", "Zed"],
              ],
            })}
            {row("editorAutoSave")}
            {row("editorAutoSaveDelayMs", {
              number: { min: 100, max: 60000 },
              disabled: !s.editorAutoSave,
            })}
            {row("editorFinalNewline")}
          </SettingsGroup>
          <SettingsGroup title={msg("Editor")}>
            {row("editorFont", {
              placeholder: msg("Use terminal font"),
            })}
            {row("codeFontSize", {
              number: { min: 10, max: 18, unit: "px" },
            })}
            {row("editorWordWrap")}
            {row("editorMinimap")}
          </SettingsGroup>
          <SettingsGroup title={msg("Diffs")}>
            {row("gitFileDiffLayout", { options: diffLayouts, segmented: true })}
            {row("wrapLines")}
            {row("diffShowWhitespace")}
            {row("collapseUnchanged")}
          </SettingsGroup>
          <SettingsGroup title={msg("Markdown")}>
            {row("markdownView", {
              options: ["Rich", "Source", "Preview"].map((v) => [v, v]),
              segmented: true,
            })}
            {row("editorSpellcheck")}
          </SettingsGroup>
        </>
      );
    case "chat-ui":
      return (
        <>
          <ChatPreview />
          <SettingsGroup title={msg("Appearance")}>
            {row("chatFontSize", {
              number: { min: 10, max: 18, unit: "px" },
            })}
            {row("chatWidth", {
              options: [
                ["comfortable", "Comfortable"],
                ["wide", "Wide"],
                ["full", "Full"],
              ],
              segmented: true,
            })}
          </SettingsGroup>
          <SettingsGroup title={msg("Chat behavior")}>
            {row("generatedChatTitles")}
            {row("chatQueueFollowups")}
            {row("chatSendWithModifier")}
            {row("chatAutoContinue")}
            {row("promptSuggestions")}
            {row("turnUndo")}
          </SettingsGroup>
          <SettingsGroup title={msg("Voice input")}>
            {row("voiceLanguage", { options: speechLanguages })}
            {row("voiceMicrophone", { options: microphones })}
            {row("voiceWords", { multiline: true })}
          </SettingsGroup>
        </>
      );
    case "terminal":
      return (
        <>
          <TerminalSections
            target={target}
            panels={{
              shell: (
                <>
                  <SettingsGroup title={msg("Shell")} description={msg("The shell and its arguments apply to new sessions.")}>
                    {row("terminalShell", {
                      placeholder: msg("Use login shell"),
                    })}
                    {row("terminalShellArgs")}
                    {row("terminalLimit", {
                      number: { min: 0, max: 4096 },
                      detail: msg("Use 0 to set the limit automatically."),
                    })}
                    {row("terminalScrollback", {
                      number: { min: 1, max: 100000 },
                    })}
                  </SettingsGroup>
                </>
              ),
              appearance: (
                <>
                  <Suspense fallback={null}>
                    <TerminalPreview />
                  </Suspense>
                  <SettingsGroup title={msg("Terminal appearance")} description={msg("The preview shows the active theme only.")}>
                    {row("terminalTheme", {
                      options: [
                        ["match", "Match app"],
                        ["dark", "Dark"],
                        ["light", "Light"],
                      ],
                      segmented: true,
                    })}
                    {row("terminalDarkTheme", {
                      options: [
                        ["soviff", "Match app"],
                        ["dark", "Dark"],
                        ["catppuccin-mocha", "Catppuccin Mocha"],
                        ["solarized", "Solarized Dark"],
                      ],
                    })}
                    {row("terminalLightTheme", {
                      options: [
                        ["soviff", s.terminalTheme === "light" && s.lightTheme === "light" ? "Tango Light" : "Soviff"],
                        ["solarized", "Solarized Light"],
                      ],
                    })}
                  </SettingsGroup>
                  <SettingsGroup title={msg("Typography")}>
                    {row("terminalFont")}
                    {row("terminalSize", { number: { min: 6, max: 96, unit: "px" } })}
                    {row("terminalWeight", {
                      options: [
                        ["normal", "Normal"],
                        ["500", "Medium"],
                        ["bold", "Bold"],
                      ],
                    })}
                    {row("terminalLineHeight", {
                      number: { min: 1, max: 4, step: 0.1 },
                    })}
                    {row("terminalLigatures", { detail: msg("Requires a font with programming ligatures.") })}
                  </SettingsGroup>
                  <SettingsGroup title={msg("Terminal Cursor")}>
                    {row("terminalCursor", {
                      options: [
                        ["block", "Block cursor"],
                        ["underline", "Underline"],
                        ["bar", "Bar"],
                      ],
                      segmented: true,
                    })}
                    {row("terminalBlink")}
                    {row("terminalCursorOpacity", {
                      number: { min: 0, max: 1, step: 0.05 },
                    })}
                  </SettingsGroup>
                  <SettingsGroup title={msg("Custom colors")} description={msg("JSON colors override the selected palette. Reset them to use the palette again.")}>
                    <SettingRow
                      name="Import terminal theme"
                      detail={msg(
                        "Import colors for the active terminal theme.",
                      )}
                    >
                      <SettingsFileButton
                        label={msg("Import terminal theme")}
                        disabled={action.isPending}
                        onFile={(file) =>
                          action.mutate(async () =>
                            importTheme(
                              /\.ya?ml$/i.test(file.name) ? "yaml" : "config",
                              await file.text(),
                            ),
                          )
                        }
                      />
                      {runButton(msg("Import Ghostty config"), () =>
                        importTheme("ghostty"),
                      )}
                    </SettingRow>
                    {feedback}
                    {row("terminalDarkColors", {
                      multiline: true,
                    })}
                    {row("terminalLightColors", {
                      multiline: true,
                    })}
                  </SettingsGroup>
                </>
              ),
              rendering: (
                <>
                  <SettingsGroup title={msg("Rendering")}>
                    {row("terminalGPU")}
                    {row("terminalBoldBright")}
                    {row("terminalMinimumContrast", {
                      options: [
                        ["0", "Auto"],
                        ...[1, 2, 3, 4.5, 7, 21].map((n) => [
                          String(n),
                          String(n),
                        ]),
                      ],
                    })}
                    {row("terminalInlineImages")}
                    {row("terminalInactiveOpacity", {
                      detail: msg("Applies to unfocused terminals in split panes."),
                      number: { min: 0.1, max: 1, step: 0.05 },
                    })}
                  </SettingsGroup>
                </>
              ),
              interaction: (
                <>
                  <SettingsGroup title={msg("Interaction")}>
                    {osPlatform !== "win" && row("terminalOptionAlt")}
                    {row("terminalCopySelect")}
                    {row("terminalRightPaste")}
                    {row("terminalFocusMouse")}
                    {row("terminalClipboard")}
                  </SettingsGroup>
                  <SettingsGroup
                    id="terminal-url-clicks"
                    title={msg("Terminal URL clicks")}
                    description={msg(
                      "Configure clicks on detected URLs in terminal panes and chat transcripts.",
                    )}
                  >
                    {row("chatLinkClickBehavior", {
                      options: linkClickOptions,
                      segmented: true,
                      detail: msg(
                        "Choose what a left click does. Cmd/Ctrl-click always opens directly.",
                      ),
                    })}
                    {row("terminalMiddleClickBehavior", {
                      options: linkClickOptions,
                      segmented: true,
                      detail: msg(
                        "Choose what a mouse-wheel click does on a detected URL.",
                      ),
                    })}
                  </SettingsGroup>
                </>
              ),
              sessions: (
                <>
                  <SettingsGroup
                    title={msg("Manage sessions")}
                    id="manage-sessions"
                  >
                    <SessionSettings />
                  </SettingsGroup>
                </>
              ),
              commands: <QuickCommandSettings />,
            }}
          />
        </>
      );
    case "orchestration":
      return (
        <>
          <div className="mb-5">
            <SettingsSegmentedControl
              size="sm"
              ariaLabel={msg("Orchestration settings")}
              value={target === "teams" ? "teams" : "general"}
              options={[
                { value: "general", label: msg("General") },
                { value: "teams", label: msg("Teams") },
              ]}
              onChange={(value) => useRouterStore.getState().navigate({
                screen: "settings",
                settingsSection: "orchestration",
                target: value === "teams" ? "teams" : undefined,
              })}
            />
          </div>
          {target === "teams" ? <TeamsSettings /> : (
            <Suspense fallback={null}>
              <OrchestrationCoverage>
                <SettingsGroup title={msg("Agent orchestration")}>
                  {row("orchestrationEnabled", {
                    detail: msg(
                      "Allow coordinator chats to start and manage worker chats.",
                    ),
                  })}
                  {row("maximumParallelWorkers", {
                    number: { min: 1, max: 64 },
                    detail: msg(
                      "Limit the number of workers running at the same time.",
                    ),
                  })}
                  {row("nestedWorkerMaxDepth", {
                    number: { min: 1, max: 64 },
                    detail: msg(
                      "A depth of 1 lets only the coordinator start workers.",
                    ),
                  })}
                  {row("orchestrationAutoCloseWorkers", {
                    detail: msg(
                      "Close a finished worker chat after two idle minutes unless you choose Keep open.",
                    ),
                  })}
                  {row("workersInheritPermissions", {
                    detail: msg(
                      "New workers use the permissions mode of their coordinator.",
                    ),
                  })}
                  {row("coordinatorApprovals", {
                    detail: msg(
                      "Allow a coordinator to answer a worker’s tool permission prompt. User questions still need a user reply.",
                    ),
                  })}
                </SettingsGroup>
              </OrchestrationCoverage>
            </Suspense>
          )}
        </>
      );
    case "onboarding":
      return (
        <SettingsGroup title={msg("Onboarding checklist")}>
          <OnboardingChecklist />
          <SettingRow name="Reset onboarding">
            <OnboardingChecklist reset />
          </SettingRow>
        </SettingsGroup>
      );
    case "accounts":
      return (
        <Suspense fallback={null}>
          <ProviderAccounts provider={provider} />
        </Suspense>
      );
    case "notifications":
      return <NotificationPreferences />;
    case "workspace-cleanup":
      return (
        <>
          <SettingsGroup title={msg("New worktrees")}>
            {row("workspaceDirectory", {
              path: true,
              placeholder: msg("Use default location"),
            })}
            {row("defaultWorktreeName", {
              placeholder: msg("Auto"),
            })}
          </SettingsGroup>
          <SettingsGroup title={msg("Automatic cleanup")}>
            {row("autoCleanup", {
              detail: msg(
                "Delete inactive workspaces with a merged review and no local changes.",
              ),
            })}
            {row("cleanupInactiveDays", {
              number: { min: 1, max: 3650 },
            })}
            {row("deleteWorkspaceChats")}
            {row("alwaysForceDelete", {
              detail: msg(
                "Select force removal by default in the workspace deletion dialog.",
              ),
            })}
          </SettingsGroup>
          <SettingsGroup title={msg("Manual cleanup")}>
            <SettingRow name="Preview cleanup">
              <Button
                variant="outline"
                size="sm"
                onClick={() => openCleanup("preview")}
              >
                {msg("Preview")}
              </Button>
            </SettingRow>
            <SettingRow name="Clean up workspaces">
              <Button variant="outline" size="sm" onClick={() => openCleanup()}>
                {msg("Clean up workspaces…")}
              </Button>
            </SettingRow>
          </SettingsGroup>
        </>
      );
    case "git":
      return (
        <>
          <SettingsGroup title={msg("Branches")}>
            {row("branchPrefix")}
            <SettingRow
              name="Refresh local base"
              value={s.keepLocalMainUpToDate ?? false}
              onSave={(v) => update({ keepLocalMainUpToDate: v === "true" })}
            />
          </SettingsGroup>
          <SettingsGroup title={msg("Source control")}>
            {row("pushAfter")}
            {row("commitMessageRecipe", {
              multiline: true,
              placeholder: msg("Use default instructions"),
            })}
            {row("sourceControlCompareAgainstUpstream")}
            {row("sourceControlGroupOrder", {
              options: [
                ["changes-first", "Changes first"],
                ["staged-first", "Staged first"],
              ],
            })}
          </SettingsGroup>
          <SettingsGroup title={msg("Reviews")}>
            <ReviewSettings />
          </SettingsGroup>
        </>
      );
    case "developer-permissions":
      return <DeveloperPermissionsPane />;
    case "shortcuts":
      return <Shortcuts />;
    default:
      return null;
  }
}
