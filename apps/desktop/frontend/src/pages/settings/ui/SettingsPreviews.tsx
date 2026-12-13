import {
  CheckCircle2,
  Coffee,
  MemoryStick,
  Download,
  GitCommitHorizontal,
  Plug,
  Activity,
  RotateCcw,
} from "lucide-react";
import {
  useSettingsStore,
  resolveLightTheme,
} from "../../../entities/settings/model/settings-store";
import { msg, t } from "../../../shared/i18n/use-translate";
import { RefreshIcon } from "../../../shared/ui/refresh-icon";
import { AgentIcon } from "../../../shared/ui/agent-icon";
import { Button } from "../../../shared/ui/button";
import { usageProviderNames } from "../../../shared/api/provider-usage";
import { HeaderUsageStrip } from "../../../widgets/status-bar/HeaderUsageStrip";
import { quotaPeriod, quotaPercent } from "../../../widgets/status-bar/usage-format";
import { UsageStrip } from "../../../widgets/status-bar/UsageFooter";
import { SettingRow } from "./SettingRow";

export function ThemeChoices() {
  const { settings: s, updateSettings, systemLight } = useSettingsStore();
  const light = resolveLightTheme(s.themeMode, systemLight);
  const themes = [
    ["light", "Light"],
    ["dark", "Dark"],
    ["catppuccin-mocha", "Catppuccin Mocha"],
  ] as const;
  return (
    <section id="theme" className="settings-group">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="!m-0">{msg("Theme")}</h2>
        {(s.themeMode !== "system" || s.darkTheme !== "dark") && (
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={msg("Reset {{name}}", { name: msg("Theme") })}
            onClick={() =>
              void updateSettings({ themeMode: "system", darkTheme: "dark" })
            }
          >
            <RotateCcw />
          </Button>
        )}
      </div>
      <div className="theme-choices" id="dark-theme">
        {themes.map(([id, name]) => {
          const selected = (light ? "light" : s.darkTheme) === id;
          return (
            <button
              key={id}
              type="button"
              aria-pressed={selected}
              onClick={() =>
                void updateSettings(
                  id === "light"
                    ? { themeMode: "light" }
                    : { themeMode: "dark", darkTheme: id },
                )
              }
            >
              <span
                className="theme-thumbnail"
                data-scheme={id}
                aria-hidden="true"
              >
                <span>
                  <span>
                    <i />
                    <i />
                    <i />
                    <i />
                  </span>
                  <span>
                    <i />
                    <i />
                    <i />
                    <i />
                    <i />
                    <i />
                  </span>
                </span>
              </span>
              <span className="mt-2 flex items-center justify-between gap-1 text-left text-xs">
                {msg(name)}
                {selected && (
                  <CheckCircle2 className="size-4 shrink-0 text-primary" />
                )}
              </span>
            </button>
          );
        })}
      </div>
      <SettingRow
        name="Follow system appearance"
        value={s.themeMode === "system"}
        onSave={(v) =>
          updateSettings({
            themeMode: v === "true" ? "system" : light ? "light" : "dark",
          })
        }
      />
    </section>
  );
}

export function HeaderProviders() {
  const { settings, updateSettings } = useSettingsStore();
  const selected = settings.headerProviders;
  return (
    <SettingRow
      name="Header providers"
      value={selected.join(",")}
      onSave={() => updateSettings({ headerProviders: [] })}
    >
      {Object.entries(usageProviderNames).map(([id, name]) => {
        const chosen = selected.includes(id);
        return (
          <Button
            key={id}
            type="button"
            size="xs"
            variant={chosen ? "theme-accent" : "outline"}
            aria-label={name}
            aria-pressed={chosen}
            disabled={settings.hiddenStatusSegments?.includes(id) || (!chosen && selected.length >= 3)}
            onClick={() => void updateSettings({
              headerProviders: chosen ? selected.filter((item) => item !== id) : [...selected, id],
            })}
          >
            <AgentIcon agent={id} />
            {name}
          </Button>
        );
      })}
    </SettingRow>
  );
}

export function StatusPreview() {
  const {
    hiddenStatusSegments: hidden,
    usageDetailed,
    usageRemaining,
    checkAgentCliUpdates,
  } = useSettingsStore((s) => s.settings);
  const now = Date.now();
  const rows = Object.keys(usageProviderNames)
    .filter((id) => !hidden?.includes(id))
    .map((id) => {
      const top = {
        usedPercent: id === "codex" ? 37 : id === "claude" ? 82 : 12,
        windowDurationMins: id === "antigravity" ? 1440 : 300,
        resetsAt: Math.ceil(now / 1000) + (id === "antigravity" ? 36000 : 5400),
        group: id === "antigravity" ? "Gemini" : "",
      };
      const period = quotaPeriod(top, true);
      return {
        id, top, windows: [top], used: top.usedPercent, group: top.group,
        percent: quotaPercent(top, usageRemaining),
        period: t("Short quota " + period, period),
      };
    });
  const indicators = {
    awake: Coffee,
    blame: GitCommitHorizontal,
    resources: MemoryStick,
    ports: Plug,
    activity: Activity,
    "cli-updates": Download,
  };
  return (
    <div className="settings-sample space-y-2 text-xs" role="img" aria-label={msg("Status bar preview")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-muted-foreground">{msg("Workspace header")}</span>
        <span className="workspace-limits">
          <span className="workspace-usage"><HeaderUsageStrip rows={rows} active="codex" /></span>
          {!!rows.length && <RefreshIcon busy={false} size={12} className="text-muted-foreground" />}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-border pt-2 text-muted-foreground">
        {msg("Pinned status bar")}
        <span className="ml-auto flex items-center gap-2.5">
          {Object.entries(indicators).map(([id, Icon]) =>
            !hidden?.includes(id) && (id !== "cli-updates" || checkAgentCliUpdates) &&
            <Icon key={id} data-indicator={id} className="size-3.5" />,
          )}
        </span>
      </div>
      <div className="usage-preview">
        {rows.length ? (
          <UsageStrip rows={rows} detail={usageDetailed} format="full" remaining={usageRemaining} now={now} />
        ) : msg("Usage")}
      </div>
    </div>
  );
}

export function EditorPreview() {
  const s = useSettingsStore((state) => state.settings);
  return (
    <pre
      className="settings-sample overflow-auto"
      style={{
        fontFamily: s.editorFont || s.terminalFont,
        fontSize: s.codeFontSize,
        whiteSpace: s.editorWordWrap ? "pre-wrap" : "pre",
      }}
    >
      <span className="text-primary">const</span> pageSize = 50;{"\n"}
      <span className="text-primary">return</span> paginate(results, pageSize);
    </pre>
  );
}

export function ChatPreview() {
  const width = useSettingsStore((state) => state.settings.chatWidth);
  return (
    <div className="settings-sample">
      <div
        className="mx-auto space-y-3"
        style={{
          width: { comfortable: "65%", wide: "82%", full: "100%" }[width],
        }}
      >
        <div className="ml-auto w-fit rounded-lg bg-card px-3 py-2">
          {msg("What changed?")}
        </div>
        <div className="flex items-center gap-2">
          <AgentIcon agent="codex" />
          {msg("Updated the page size from 20 to 50.")}
        </div>
      </div>
    </div>
  );
}
