import { msg } from "../../../shared/i18n/use-translate";
import { lazy, Suspense, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { RefreshIcon, useRefresh } from "@/components/ui/refresh-icon";
import { OnboardingChecklist } from "../../onboarding/Onboarding";
import { openCleanup } from "../../../features/workspace-cleanup/cleanup";
import { useWorkspacesStore } from "../../../entities/workspace/model/workspaces-store";
import { useStatusWorkspace } from "../../../widgets/status-bar/workspace";
import { showRightPanel } from "../../../entities/workspace/model/workspace-actions";
import { useRouterStore } from "../../../shared/router/hash-router";
import {
  TrackerSettings,
  ReviewSettings,
  TaskSourceSettings,
  HostedLogin,
} from "../../tasks/TrackerSettings";
import { SessionSettings } from "../../../widgets/terminal-pane/SessionSettings";
import { QuickCommandSettings } from "../../../widgets/terminal-pane/QuickCommands";
import { Button } from "../../../shared/ui/button";
import { Switch } from "../../../shared/ui/switch";
import {
  useSettingsStore,
  type AppSettings,
} from "../../../entities/settings/model/settings-store";
import { api } from "../../../shared/api/client";
import { SettingRow } from "./SettingRow";
import { SettingsFileButton } from "./SettingsFileButton";
import { SettingsGroup } from "./SettingsGroup";
import { Shortcuts } from "./Shortcuts";
import { NotificationPreferences } from "./NotificationPreferences";

const OrchestrationCoverage = lazy(() => import("./OrchestrationCoverage").then((m) => ({ default: m.OrchestrationCoverage })));
const ProviderAccounts = lazy(() => import("./ProviderAccounts").then((m) => ({ default: m.ProviderAccounts })));

const TerminalPreview = lazy(() =>
  import("./TerminalPreview").then((m) => ({ default: m.TerminalPreview })),
);

export const modes = [
  ["ask", "Ask"],
  ["accept-edits", "Accept edits"],
  ["auto", "Auto"],
  ["full-access", "Full access"],
];

type CLI = { path: string; installed: boolean; inPath: boolean };
type EditableKey = {
  [K in keyof AppSettings]-?: NonNullable<AppSettings[K]> extends
    string | number | boolean
    ? K
    : never;
}[keyof AppSettings];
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

const linkClickOptions = [["actions", "Actions"], ["open", "Open URL"], ["none", "Leave to terminal"]];

const diffLayouts = [
  ["unified", "Unified"],
  ["split", "Split"],
];
const statusSegments = {
  codex: "Codex usage",
  claude: "Claude usage",
  antigravity: "Antigravity usage",
  activity: "Agent activity",
  ports: "Ports",
  resources: "Resource Manager",
  awake: "Keep awake",
  blame: "Git blame",
  "cli-updates": "CLI updates",
};

export function GlobalSections({ tab }: { tab: string }) {
  const currentWorkspaceId = useStatusWorkspace();
  const sessionSearchWorkspaceId = useWorkspacesStore(({ byId }) => {
    if (tab !== "session-history") return "";
    const isAvailable = (workspace: (typeof byId)[string] | undefined) =>
      workspace && !workspace.isArchived && !workspace.prunable && workspace.setupState !== "creating";
    const current = byId[currentWorkspaceId];
    if (isAvailable(current)) return current.id;
    const focused = byId[localStorage.getItem("hunklo.focusedWorkspaceId") || ""];
    if (isAvailable(focused)) return focused.id;
    return Object.values(byId).find((workspace) => workspace.isMain && isAvailable(workspace))?.id || "";
  });
  const s = useSettingsStore((state) => state.settings);
  const update = useSettingsStore((state) => state.updateSettings);
  const [message, setMessage] = useState("");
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

  function row(key: EditableKey, name: string, controls: RowOptions = {}) {
    const value = s[key];
    return (
      <SettingRow
        key={key}
        name={name}
        value={typeof value === "boolean" ? value : String(value ?? "")}
        {...controls}
        onSave={(v) =>
          update({
            [key]:
              typeof value === "boolean"
                ? v === "true"
                : typeof value === "number"
                  ? Number(v)
                  : v,
          })
        }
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
    const colors = await api("terminal/import-theme", { name, text });
    const dark =
      s.terminalTheme === "dark" ||
      (s.terminalTheme !== "light" &&
        document.documentElement.classList.contains("dark"));
    if (
      !(await update({
        [dark ? "terminalDarkColors" : "terminalLightColors"]:
          JSON.stringify(colors),
      }))
    ) {
      throw new Error(msg("Could not save terminal colors"));
    }
    setMessage(msg("Theme imported"));
  }

  switch (tab) {
    case "general":
      return (
        <>
          <SettingsGroup title={msg("Tabs")}>
            {row("editorPreviewTabsEnabled", "Preview tabs")}
            {row("ctrlTabOrderMode", "Cycle tabs in", {
              options: [
                ["mru", "Recently used order"],
                ["visual", "Tab bar order"],
              ],
              segmented: true,
            })}
          </SettingsGroup>
          <SettingsGroup title={msg("Workspaces")}>
            {row("workspaceDirectory", "Workspace directory", {
              path: true,
              placeholder: msg("Use default location"),
            })}
            {row("defaultWorktreeName", "Default new-worktree name", {
              placeholder: msg("Auto"),
            })}
            {row("defaultEditor", "Open files in", {
              options: [
                ["goland", "GoLand"],
                ["vscode", "VS Code"],
                ["cursor", "Cursor"],
                ["zed", "Zed"],
              ],
            })}
            {row(
              "workspaceStatuses",
              "Custom workspace statuses (comma-separated)",
            )}
          </SettingsGroup>
          <SettingsGroup title={msg("Confirmations")}>
            {row("confirmClosePinnedTab", "Confirm closing pinned tabs")}
            {row(
              "askBeforeClosingRunningTerminals",
              "Ask before closing running terminals",
            )}
          </SettingsGroup>
          <SettingsGroup title={msg("Command line")}>
            <SettingRow
              name="Hunklo CLI"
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
                aria-label={msg("Hunklo CLI")}
                checked={cli.data?.installed ?? false}
                disabled={!cli.data || registerCLI.isPending}
                onCheckedChange={(enabled) => registerCLI.mutate(enabled)}
              />
            </SettingRow>
          </SettingsGroup>
          {(registerCLI.error || cli.error) && (
            <p role="alert" className="text-sm text-destructive">
              {String(registerCLI.error || cli.error)}
            </p>
          )}
        </>
      );
    case "appearance":
      return (
        <>
          <SettingsGroup title={msg("Interface")}>
            {row("uiLanguage", "Interface language", {
              options: [["system", "System language"], ["en", "English"], ["ru", "Русский"]],
            })}
            {row("themeMode", "Theme", {
              options: [
                ["system", "System"],
                ["dark", "Dark"],
                ["light", "Light"],
              ],
              segmented: true,
            })}
            {row("darkTheme", "Dark theme", {
              options: [
                ["catppuccin-mocha", "Catppuccin Mocha"],
                ["dark", "Dark"],
              ],
            })}
          </SettingsGroup>
          <SettingsGroup title={msg("Status bar")} id="status-bar">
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
          </SettingsGroup>
        </>
      );
    case "input":
      return (
        <>
          <SettingsGroup title={msg("Saving")}>
            {row("editorAutoSave", "Auto save files")}
            {row("editorAutoSaveDelayMs", "Auto save delay (ms)", {
              number: { min: 100, max: 60000 },
              disabled: !s.editorAutoSave,
            })}
            {row("editorFinalNewline", "Insert final newline")}
          </SettingsGroup>
          <SettingsGroup title={msg("Editor")}>
            {row("editorFont", "Editor font family", {
              placeholder: msg("Use terminal font"),
            })}
            {row("codeFontSize", "Code font size", {
              number: { min: 10, max: 18 },
            })}
            {row("editorWordWrap", "Editor word wrap")}
            {row("editorMinimap", "Editor minimap")}
          </SettingsGroup>
          <SettingsGroup title={msg("Diffs")}>
            <SettingRow
              name="Default diff view"
              value={s.gitFileDiffLayout}
              options={diffLayouts}
              segmented
              onSave={(value) => {
                const layout = value === "split" ? "split" : "unified";
                return update({
                  gitFileDiffLayout: layout,
                  reviewLayout: layout,
                });
              }}
            />
            {row("wrapLines", "Wrap long lines")}
            {row("diffShowWhitespace", "Show whitespace in diffs")}
            {row("collapseUnchanged", "Collapse unchanged regions")}
          </SettingsGroup>
          <SettingsGroup title={msg("Markdown")}>
            {row("markdownView", "Default Markdown view", {
              options: ["Rich", "Source", "Preview"].map((v) => [v, v]),
              segmented: true,
            })}
            {row("editorSpellcheck", "Markdown spellcheck")}
          </SettingsGroup>
        </>
      );
    case "chat-ui":
      return (
        <>
          <SettingsGroup title={msg("Appearance")}>
            {row("chatWidth", "Chat width", {
              options: [
                ["comfortable", "Comfortable"],
                ["wide", "Wide"],
                ["full", "Full"],
              ],
              segmented: true,
            })}
          </SettingsGroup>
          <SettingsGroup title={msg("Chat behavior")}>
            {row("generatedChatTitles", "Generated chat titles")}
            {row("chatQueueFollowups", "Queue follow-ups")}
            {row("chatSendWithModifier", "Send with Command or Ctrl + Enter")}
            {row("chatAutoContinue", "Continue when a usage limit resets")}
            {row("skipCodexResetConfirmation", "Skip Codex reset confirmation")}
          </SettingsGroup>
        </>
      );
    case "terminal":
      return (
        <>
          <Suspense fallback={null}>
            <TerminalPreview />
          </Suspense>
          <SettingsGroup title={msg("Shell")}>
            {row("terminalShell", "Default shell", {
              placeholder: msg("Use login shell"),
            })}
            {row("terminalShellArgs", "Shell arguments")}
            {row("terminalLimit", "Running terminal limit", {
              number: { min: 0, max: 4096 },
              detail: msg("Use 0 for no limit."),
            })}
            {row("terminalScrollback", "Scrollback rows", {
              number: { min: 1, max: 100000 },
            })}
          </SettingsGroup>
          <SettingsGroup title={msg("Terminal appearance")}>
            {row("terminalTheme", "Theme mode", {
              options: [
                ["match", "Match app"],
                ["dark", "Dark"],
                ["light", "Light"],
              ],
              segmented: true,
            })}
            {row("terminalDarkTheme", "Dark theme", {
              options: [
                ["hunklo", "Match app"],
                ["dark", "Dark"],
                ["catppuccin-mocha", "Catppuccin Mocha"],
                ["solarized", "Solarized Dark"],
              ],
            })}
            {row("terminalLightTheme", "Light theme", {
              options: [
                ["hunklo", "Builtin Tango Light"],
                ["solarized", "Solarized Light"],
              ],
            })}
            <SettingRow
              name="Import terminal theme"
              detail={msg("Import colors for the active terminal theme.")}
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
              {runButton(msg("Import Ghostty config"), () => importTheme("ghostty"))}
            </SettingRow>
            {row("terminalDarkColors", "Dark color overrides", {
              multiline: true,
            })}
            {row("terminalLightColors", "Light color overrides", {
              multiline: true,
            })}
          </SettingsGroup>
          <SettingsGroup title={msg("Typography")}>
            {row("terminalFont", "Font family")}
            {row("terminalSize", "Font size", { number: { min: 6, max: 96 } })}
            {row("terminalWeight", "Font weight", {
              options: [
                ["normal", "Normal"],
                ["500", "Medium"],
                ["bold", "Bold"],
              ],
            })}
            {row("terminalLineHeight", "Line height", {
              number: { min: 1, max: 4, step: 0.1 },
            })}
            {row("terminalLigatures", "Ligatures")}
          </SettingsGroup>
          <SettingsGroup title={msg("Terminal Cursor")}>
            {row("terminalCursor", "Cursor shape", {
              options: [
                ["block", "Block"],
                ["underline", "Underline"],
                ["bar", "Bar"],
              ],
              segmented: true,
            })}
            {row("terminalBlink", "Blink cursor")}
            {row("terminalCursorOpacity", "Cursor opacity", {
              number: { min: 0, max: 1, step: 0.05 },
            })}
          </SettingsGroup>
          <SettingsGroup title={msg("Rendering")}>
            {row("terminalGPU", "GPU acceleration")}
            {row("terminalBoldBright", "Draw bold text in bright colors")}
            {row("terminalMinimumContrast", "Minimum contrast ratio", {
              options: [
                ["0", "Auto"],
                ...[1, 2, 3, 4.5, 7, 21].map((n) => [String(n), String(n)]),
              ],
            })}
            {row("terminalInlineImages", "Inline images")}
            {row("terminalInactiveOpacity", "Inactive pane opacity", {
              number: { min: 0.1, max: 1, step: 0.05 },
            })}
          </SettingsGroup>
          <SettingsGroup title={msg("Interaction")}>
            {row("terminalOptionAlt", "Option as Alt")}
            {row("terminalCopySelect", "Copy on select")}
            {row("terminalRightPaste", "Right-click paste")}
            {row("terminalFocusMouse", "Focus follows mouse")}
            {row("terminalClipboard", "OSC 52 clipboard")}
          </SettingsGroup>
          <SettingsGroup title={msg("Manage sessions")} id="manage-sessions">
            <SessionSettings />
          </SettingsGroup>
          {feedback}
        </>
      );
    case "browser":
      return (
        <>
        <SettingsGroup id="terminal-url-clicks" title={msg("Terminal URL clicks")} description={msg("Configure clicks on detected URLs in terminal panes and chat transcripts.")}>
          {row("chatLinkClickBehavior", "Plain click", { options: linkClickOptions, segmented: true, detail: msg("Choose what a left click does. Cmd/Ctrl-click always opens directly.") })}
          {row("terminalMiddleClickBehavior", "Middle click", { options: linkClickOptions, segmented: true, detail: msg("Choose what a mouse-wheel click does on a detected URL.") })}
        </SettingsGroup>
        <SettingsGroup title={msg("Browsing")}>
          {row("browserHome", "Default home page", {
            placeholder: msg("Blank tab"),
          })}
          {row("browserZoom", "Default zoom", {
            options: [75, 90, 100, 110, 125, 150, 175, 200].map((n) => [
              String(n),
              n + "%",
            ]),
          })}
          {row("browserSearch", "Default search engine", {
            options: ["Google", "DuckDuckGo", "Bing"].map((n) => [n, n]),
          })}
          {row("browserLabels", "Localhost worktree labels")}
          {row("browserRouting", "Link routing", {
            options: [
              ["hunklo", "Localhost in Hunklo"],
              ["system", "System browser"],
            ],
          })}
        </SettingsGroup>
        </>
      );
    case "orchestration":
      return (
        <Suspense fallback={null}>
          <OrchestrationCoverage>
          <SettingsGroup title={msg("Agent orchestration")}>
            {row("orchestrationEnabled", "Agent orchestration", { detail: msg("Allow coordinator chats to start and manage worker chats.") })}
            {row("maximumParallelWorkers", "Maximum parallel workers", {
              number: { min: 1, max: 64 },
              detail: msg("Limit the number of workers running at the same time."),
            })}
            {row("nestedWorkerMaxDepth", "Maximum nested worker depth", {
              number: { min: 1, max: 64 },
              detail: msg("A depth of 1 lets only the coordinator start workers."),
            })}
            {row("orchestrationAutoCloseWorkers", "Auto-close finished workers", { detail: msg("Close a finished worker chat after two idle minutes unless you choose Keep open.") })}
            {row("workersInheritPermissions", "Workers inherit permissions", { detail: msg("New workers use the permissions mode of their coordinator.") })}
            {row("coordinatorApprovals", "Let coordinators approve worker permission prompts", { detail: msg("Allow a coordinator to answer a worker’s tool permission prompt. User questions still need a user reply.") })}
          </SettingsGroup>
          </OrchestrationCoverage>
        </Suspense>
      );
    case "onboarding":
      return <OnboardingChecklist />;
    case "dev-tools":
      return (
        <SettingsGroup>
          <SettingRow name="Reset onboarding">
            <OnboardingChecklist reset />
          </SettingRow>
        </SettingsGroup>
      );
    case "automations":
      return (
        <SettingsGroup>
          {row("showAutomations", "Show automations button")}
          <SettingRow
            name="Open automations"
            detail={msg("Create schedules and inspect recent runs.")}
          >
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                useRouterStore.getState().navigate({ screen: "automations" })
              }
            >
              {msg("Open automations")}
            </Button>
          </SettingRow>
        </SettingsGroup>
      );
    case "accounts":
      return <Suspense fallback={null}><ProviderAccounts /></Suspense>;
    case "quick-commands":
      return <QuickCommandSettings />;
    case "session-history":
      return (
        <SettingsGroup title={msg("Session search")}>
          <SettingRow
            name="Open in the sidebar"
            detail={sessionSearchWorkspaceId ? msg("Search chats and imported agent sessions.") : msg("Open a workspace to search sessions in its sidebar.")}
          >
            <Button
              variant="outline"
              size="sm"
              disabled={!sessionSearchWorkspaceId}
              onClick={() => {
                useRouterStore.getState().navigate({ screen: "workspaces", workspaceId: sessionSearchWorkspaceId });
                showRightPanel("Sessions");
              }}
            >
              {msg("Open")}
            </Button>
          </SettingRow>
          <SettingRow
            name="Rebuild search index"
            detail={msg("Rebuild the search index for chat messages.")}
          >
            {runButton(msg("Rebuild"), async () => {
              await api("sessions/rebuild");
              setMessage(msg("Search index rebuilt"));
            })}
            {feedback}
          </SettingRow>
        </SettingsGroup>
      );
    case "notifications":
      return <NotificationPreferences />;
    case "experimental":
      return (
        <SettingsGroup>
          {row("agentDashboard", "Agent dashboard")}
        </SettingsGroup>
      );
    case "workspace-cleanup":
      return (
        <>
          <SettingsGroup title={msg("Automatic cleanup")}>
            {row("autoCleanup", "Automatically delete merged workspaces", {
              detail:
                msg("Delete inactive workspaces with a merged review and no local changes."),
            })}
            {row("cleanupInactiveDays", "Inactive for days", {
              number: { min: 1, max: 3650 },
            })}
            {row(
              "deleteWorkspaceChats",
              "Delete chats with deleted workspaces",
            )}
            {row("alwaysForceDelete", "Always force delete", {
              detail:
                msg("Select force removal by default in the workspace deletion dialog."),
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
              <Button variant="outline" size="sm" onClick={() => openCleanup()}>{msg("Clean up workspaces…")}</Button>
            </SettingRow>
          </SettingsGroup>
        </>
      );
    case "git":
      return (
        <>
          <SettingsGroup title={msg("Branches")}>
            {row("branchPrefix", "Branch prefix")}
            <SettingRow
              name="Refresh local base"
              value={s.keepLocalMainUpToDate ?? false}
              onSave={(v) => update({ keepLocalMainUpToDate: v === "true" })}
            />
          </SettingsGroup>
          <SettingsGroup title={msg("Source control")}>
            {row("pushAfter", "Push after commit")}
            {row("commitMessageRecipe", "Commit message recipe", {
              multiline: true,
              placeholder: msg("Use default instructions"),
            })}
            {row(
              "sourceControlCompareAgainstUpstream",
              "Compare against the upstream branch",
            )}
            <SettingRow
              name="Source control group order"
              value={s.sourceControlGroupOrder || "staged-first"}
              options={[
                ["staged-first", "Staged first"],
                ["changes-first", "Changes first"],
              ]}
              onSave={(sourceControlGroupOrder) =>
                update({ sourceControlGroupOrder })
              }
            />
            {row("collapseViewed", "Mark file viewed collapses it")}
          </SettingsGroup>
          <SettingsGroup title={msg("Reviews")}>
            <ReviewSettings />
          </SettingsGroup>
        </>
      );
    case "developer-permissions":
      return (
        <SettingsGroup title={msg("System access")}>
          <SettingRow
            name="macOS permissions"
            detail={msg("Review disk access, accessibility, automation, screen recording and local network access in System Settings.")}
          >
            {runButton(msg("Open System Settings"), async () => {
              await api("settings/system-permissions");
            })}
            {feedback}
          </SettingRow>
        </SettingsGroup>
      );
    case "privacy":
      return (
        <SettingsGroup title={msg("Diagnostics")}>
          <SettingRow
            name="Export diagnostics"
            detail={msg("Download the app, platform and runtime versions for a support report.")}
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
              link.download = "hunklo-diagnostics.json";
              link.click();
              setTimeout(() => URL.revokeObjectURL(href), 1000);
            })}
            {feedback}
          </SettingRow>
        </SettingsGroup>
      );
    case "advanced":
      return (
        <SettingsGroup>{row("retry", "Retry transient errors")}</SettingsGroup>
      );
    case "shortcuts":
      return <Shortcuts />;
    case "task-sources":
      return (
        <SettingsGroup title={msg("Connected sources")}>
          <TaskSourceSettings />
        </SettingsGroup>
      );
    case "integrations":
      return (
        <>
          <SettingsGroup title={msg("Source control")}>
            <HostedLogin name="GitHub" />
            <HostedLogin name="GitLab" />
          </SettingsGroup>
          <SettingsGroup title={msg("Issue trackers")}>
            <TrackerSettings name="Linear" />
            <TrackerSettings name="Jira" />
          </SettingsGroup>
        </>
      );
    default:
      return null;
  }
}
