import { RefreshIcon, useRefresh } from "@/components/ui/refresh-icon";
import { OrchestrationCoverage } from "./OrchestrationCoverage";
import {OnboardingChecklist} from "../../onboarding/Onboarding";
import { openCleanup } from "../../../features/workspace-cleanup/cleanup";
import {useRouterStore} from "../../../shared/router/hash-router";
import {NotificationPreferences} from "./NotificationPreferences";
import {TrackerSettings,ReviewSettings,TaskSourceSettings,HostedLogin} from "../../tasks/TrackerSettings";
import { ProviderAccounts } from "./ProviderAccounts";
import { SessionSettings } from "../../../widgets/terminal-pane/SessionSettings";
import { QuickCommandSettings } from "../../../widgets/terminal-pane/QuickCommands";
import { useState } from "react";
import { Button } from "../../../shared/ui/button";
import { Switch } from "../../../shared/ui/switch";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  useSettingsStore,
  type AppSettings,
} from "../../../entities/settings/model/settings-store";
import type { Provider } from "../../../entities/provider/model/types";
import { api } from "../../../shared/api/client";
import { SettingRow } from "./SettingRow";
import { Shortcuts } from "./Shortcuts";

export const modes = [
  ["ask", "Ask"],
  ["accept-edits", "Accept edits"],
  ["auto", "Auto"],
  ["full-access", "Full access"],
];
type CLI = { path: string; installed: boolean; inPath: boolean };
export function GlobalSections({
  tab,
  providers,
}: {
  tab: string;
  providers: Provider[];
}) {
  const s = useSettingsStore((state) => state.settings);
  const update = useSettingsStore((state) => state.updateSettings);
  const cli = useQuery({
    queryKey: ["settings-cli"],
    queryFn: () => api<CLI>("settings/cli"),
    enabled: tab === "general",
  });
  const registerCLI = useMutation({
    mutationFn: (enabled: boolean) => api("settings/cli/" + (enabled ? "register" : "remove")),
    onSuccess: () => cli.refetch(),
  });
  const { refresh, refreshing } = useRefresh(() => cli.refetch(), cli.isFetching);
  const [error, setError] = useState("");
  function row(
    key: keyof AppSettings,
    name: string,
    options?: string[][],
    segmented = false,
    path = false,
  ) {
    const value = s[key];
    return (
      <SettingRow
        key={key}
        name={name}
        value={typeof value === "boolean" ? value : String(value ?? "")}
        options={options}
        segmented={segmented}
        path={path}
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
  switch (tab) {
    case "browser": return <>
      {row("browserHome","Default home page")}
      {row("browserZoom","Default zoom",[75,90,100,110,125,150,175,200].map(n=>[String(n),n+"%"]))}
      {row("browserSearch","Default search engine",["Google","DuckDuckGo","Bing"].map(n=>[n,n]))}
      {row("browserLabels","Localhost worktree labels")}
      {row("browserRouting","Link routing",[["hunklo","Localhost in Hunklo"],["system","System browser"]])}
    </>;
    case "orchestration":
      return <>
        {row("orchestrationEnabled", "Agent orchestration")}
        {row("maximumParallelWorkers", "Maximum parallel workers")}
        {row("workersInheritPermissions", "Workers inherit permissions")}
        {row("coordinatorApprovals", "Let coordinators approve worker permission prompts")}
        <OrchestrationCoverage />
      </>;
    case "onboarding":return <OnboardingChecklist/>;
    case "dev-tools":return <OnboardingChecklist reset/>;
    case "automations": return <>{row("showAutomations","Show automations button")}<SettingRow name="Open automations" detail="Create schedules and inspect recent runs."><button className="btn" onClick={()=>useRouterStore.getState().navigate({screen:"automations"})}>Open automations</button></SettingRow></>;
    case "accounts":
      return (
        <>
          <ProviderAccounts />
          {row("shareCodexHistory", "Share Codex history across accounts")}
          {row("pollClaudeUsage", "Poll Claude usage")}
        </>
      );
    case "quick-commands":
      return <QuickCommandSettings />;
    case "terminal":
      return (
        <>
          {row("terminalShell", "Default shell")}
          {row("terminalLimit", "Running terminal limit")}
          {row("terminalScrollback", "Scrollback rows")}
          {row("terminalShellArgs", "Shell arguments")}
          {row(
            "askBeforeClosingRunningTerminals",
            "Ask before closing running terminals",
          )}
          {row("terminalDarkTheme", "Dark theme", [
            ["hunklo", "Ghostty Default Style Dark"],
            ["solarized", "Solarized Dark"],
          ])}
          {row("terminalLightTheme", "Light theme", [
            ["hunklo", "Builtin Tango Light"],
            ["solarized", "Solarized Light"],
          ])}
          {row("terminalFont", "Font family")}
          {row("terminalSize", "Font size")}
          {row("terminalWeight", "Font weight", [
            ["normal", "Normal"],
            ["500", "Medium"],
            ["bold", "Bold"],
          ])}
          {row("terminalLineHeight", "Line height")}
          {row("terminalCursor", "Cursor shape", [
            ["block", "Block"],
            ["underline", "Underline"],
            ["bar", "Bar"],
          ])}
          {row("terminalBlink", "Blink cursor")}
          {row("terminalGPU", "GPU acceleration")}
          {row("terminalLigatures", "Ligatures")}
          {row("terminalOptionAlt", "Option as Alt")}
          {row("terminalCopySelect", "Copy on select")}
          {row("terminalRightPaste", "Right-click paste")}
          {row("terminalFocusMouse", "Focus follows mouse")}
          {row("terminalClipboard", "OSC 52 clipboard")}
          {row("terminalTheme", "Theme mode", [
            ["match", "Match"],
            ["dark", "Dark"],
            ["light", "Light"],
          ])}
          {row("terminalInactiveOpacity", "Inactive pane opacity")}
          {row("terminalCursorOpacity", "Cursor opacity")}
          {row("terminalDarkColors", "Dark color overrides")}
          {row("terminalLightColors", "Light color overrides")}
          <SettingRow name="Import terminal theme">
            <input
              aria-label="Import terminal theme"
              type="file"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                try {
                  const text = await file.text();
                  const name = /\.ya?ml$/i.test(file.name) ? "yaml" : "config";
                  const colors = await api("terminal/import-theme", {
                    name,
                    text,
                  });
                  await update({
                    [document.documentElement.classList.contains("dark")
                      ? "terminalDarkColors"
                      : "terminalLightColors"]: JSON.stringify(colors),
                  });
                  setError("Theme imported");
                } catch (e) {
                  setError(String(e));
                }
              }}
            />
            <button
              onClick={() =>
                void api("terminal/import-theme", { name: "ghostty" })
                  .then((colors) =>
                    update({
                      [document.documentElement.classList.contains("dark")
                        ? "terminalDarkColors"
                        : "terminalLightColors"]: JSON.stringify(colors),
                    }),
                  )
                  .catch((e) => setError(String(e)))
              }
            >
              Import Ghostty config
            </button>
          </SettingRow>
          <SettingRow name="Manage sessions">
            <SessionSettings />
            <span role="status">{error}</span>
          </SettingRow>
        </>
      );
    case "session-history": return (
          <SettingRow
            name="Rebuild search index"
            detail="Rebuild the search index for chat messages."
          >
            <button
              onClick={() =>
                void api("sessions/rebuild")
                  .then(() => setError("Search index rebuilt"))
                  .catch((e) => setError(String(e)))
              }
            >
              Rebuild
            </button>
            {error && <span role="status">{error}</span>}
          </SettingRow>
    );
    case "agents": return null;
    case "chat-ui":
      return (
        <>
          {row("chatWidth", "Chat width", [["comfortable","Comfortable"],["wide","Wide"],["full","Full"]], true)}
          {row("chatQueueFollowups", "Queue follow-ups")}
          {row("chatSendWithModifier", "Send with Command or Ctrl + Enter")}
          {row("chatAutoContinue", "Continue when a usage limit resets")}
        </>
      );
    case "notifications":return <NotificationPreferences/>;
    case "experimental":return row("agentDashboard","Agent dashboard");
    case "appearance":
      return (
        <>
          {row(
            "themeMode",
            "Theme",
            [
              ["system", "System"],
              ["light", "Light"],
              ["dark", "Dark"],
            ],
            true,
          )}
          {row(
            "reviewLayout",
            "Default diff view",
            [
              ["split", "Split"],
              ["unified", "Unified"],
            ],
            true,
          )}
          {row("wrapLines", "Wrap long lines")}
          {row(
            "codeFontSize",
            "Code font size",
            Array.from({ length: 9 }, (_, i) => [
              String(i + 10),
              i + 10 + " px",
            ]),
          )}
          <h2 id="status-bar">Status bar</h2>
          {Object.entries({
            codex: "Codex usage", claude: "Claude usage", antigravity: "Antigravity usage", activity: "Agent activity",
            ports: "Ports", resources: "Resource Manager", awake: "Keep awake", blame: "Git blame", "cli-updates": "CLI updates",
          }).map(([id, name]) => {
            const hidden = s.hiddenStatusSegments || [];
            return <SettingRow key={id} name={name} value={!hidden.includes(id)}
              onSave={v => update({
                hiddenStatusSegments: v === "true" ? hidden.filter(k => k !== id) : [...hidden, id],
              })} />;
          })}
          <SettingRow name="Usage format" value={s.usageRemaining ? "remaining" : "used"}
            options={[["used", "% used"], ["remaining", "% remaining"]]}
            onSave={v => update({usageRemaining: v === "remaining"})} />
        </>
      );
    case "input": return <>
          {row("editorAutoSave", "Auto save files")}
          {row("editorAutoSaveDelayMs", "Auto save delay (ms)")}
          {row("editorFinalNewline", "Insert final newline")}
          {row("editorWordWrap", "Editor word wrap")}
          {row("editorMinimap", "Editor minimap")}
          {row("editorFont", "Editor font family")}
          {row("editorSpellcheck", "Markdown spellcheck")}
          {row("collapseUnchanged", "Collapse unchanged regions")}
          {row(
            "markdownView",
            "Default Markdown view",
            ["Rich", "Source", "Preview"].map((v) => [v, v]),
          )}
    </>;
    case "general":
      return (
        <>
          <h2>Workspaces</h2>
          {row("defaultEditor", "Open files in", [
            ["goland", "GoLand"],
            ["vscode", "VS Code"],
            ["cursor", "Cursor"],
            ["zed", "Zed"],
          ])}
          {row("defaultWorktreeName", "Default new-worktree name")}
          {row(
            "workspaceDirectory",
            "Workspace directory",
            undefined,
            false,
            true,
          )}
          {row("workspaceStatuses","Custom workspace statuses (comma-separated)")}
          <h2>Command line</h2>
          <SettingRow name="Hunklo CLI" detail={cli.data
            ? cli.data.path + (cli.data.inPath ? "" : " · Add its directory to your shell PATH")
            : "Checking CLI registration…"}>
            <Button variant="ghost" size="icon-xs" aria-label="Refresh CLI status" aria-busy={refreshing} disabled={refreshing || registerCLI.isPending} onClick={() => void refresh()}><RefreshIcon busy={refreshing} /></Button>
            <Switch aria-label="Hunklo CLI" checked={cli.data?.installed ?? false} disabled={!cli.data || registerCLI.isPending} onCheckedChange={enabled => registerCLI.mutate(enabled)} />
          </SettingRow>
          {(registerCLI.error || cli.error) && <div role="alert" className="text-destructive">{String(registerCLI.error || cli.error)}</div>}
        </>
      );
    case "workspace-cleanup":
      return (
        <>
          {row("autoCleanup","Automatically delete merged workspaces")}
          <p>Delete workspaces with a merged review and nothing left to lose after the inactivity period.</p>
          {row("cleanupInactiveDays","Inactive for days")}
          {row("deleteWorkspaceChats","Delete chats with deleted workspaces")}
          {row("alwaysForceDelete","Always force delete")}
          <button onClick={()=>openCleanup("preview")}>Preview cleanup</button>
          <button onClick={()=>openCleanup()}>Clean up workspaces…</button>
        </>
      );
    case "git":
      return (
        <>
          <ReviewSettings/>{row("pushAfter", "Push after commit")}
          {row("commitMessageRecipe", "Commit message recipe")}
          {row("sourceControlCompareAgainstUpstream", "Compare against the upstream branch")}
          {row("sourceControlGroupOrder", "Source control group order", [
            ["staged-first", "Staged first"],
            ["changes-first", "Changes first"],
          ])}
          {row("collapseViewed", "Mark file viewed collapses it")}
          {row("branchPrefix", "Branch prefix")}
          <SettingRow
            name="Refresh local base"
            value={s.keepLocalMainUpToDate ?? false}
            onSave={(v) => update({ keepLocalMainUpToDate: v === "true" })}
          />
        </>
      );
    case "developer-permissions":
      return (
        <SettingRow
          name="macOS permissions"
          detail="Review disk access, accessibility, automation, screen recording and local network access in System Settings."
        >
          <button
            className="btn"
            onClick={() =>
              void api("settings/system-permissions").catch((e) =>
                setError(String(e)),
              )
            }
          >
            Open System Settings
          </button>
          {error && <span role="alert">{error}</span>}
        </SettingRow>
      );
    case "privacy":
      return (
        <>
          <SettingRow name="Usage data" />

          <SettingRow
            name="Export diagnostics"
            detail="Download the app, platform and runtime versions for a support report."
          >
            <button
              className="btn"
              onClick={async () => {
                try {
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
                } catch (e) {
                  setError(String(e));
                }
              }}
            >
              Export
            </button>
            {error && <span role="alert">{error}</span>}
          </SettingRow>
        </>
      );
    case "advanced":
      return row("retry", "Retry transient errors");
    case "shortcuts":
      return <Shortcuts />;
    case "task-sources":return <TaskSourceSettings/>;
    case "integrations":
      return (<>
        <HostedLogin name="GitHub"/><HostedLogin name="GitLab"/><TrackerSettings name="Linear"/><TrackerSettings name="Jira"/></>
      );
    default:
      return null;
  }
}
