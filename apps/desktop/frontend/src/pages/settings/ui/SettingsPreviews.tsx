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
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { appThemes } from "../../../shared/lib/app-themes";
import { msg } from "../../../shared/i18n/use-translate";
import { AgentIcon } from "../../../shared/ui/agent-icon";
import { Button } from "../../../shared/ui/button";
import { usageProviderNames } from "../../../shared/api/provider-usage";
import { headerQuotas } from "../../../widgets/status-bar/usage-format";
import { UsageStrip } from "../../../widgets/status-bar/UsageFooter";
import { editorTypography } from "../../../widgets/editor/typography";
import { SettingRow } from "./SettingRow";
import { SettingsGroup } from "./SettingsGroup";
import { SettingsSegmentedControl } from "./SettingsSegmentedControl";

const themeModes = [["system", "System"], ["light", "Light"], ["dark", "Dark"]] as const;
const themeGroups = [["light", "Light theme"], ["dark", "Dark theme"]] as const;

export function ThemeChoices() {
  const { settings: s, updateSettings } = useSettingsStore();
  const changed = s.themeMode !== "system" || s.lightTheme !== "light" || s.darkTheme !== "dark";
  function choose(theme: (typeof appThemes)[number]) {
    const slot = theme.scheme === "light" ? { lightTheme: theme.id } : { darkTheme: theme.id };
    void updateSettings(s.themeMode === "system" ? slot : { ...slot, themeMode: theme.scheme });
  }
  return (
    <SettingsGroup
      id="theme"
      title={msg("Theme")}
      action={changed && (
        <Button
          size="icon-xs"
          variant="ghost"
          className="settings-reset"
          aria-label={msg("Reset {{name}}", { name: msg("Theme") })}
          onClick={() =>
            void updateSettings({ themeMode: "system", lightTheme: "light", darkTheme: "dark" })
          }
        >
          <RotateCcw className="size-3.5" />
        </Button>
      )}
    >
      <SettingRow
        name="Color mode"
        detail={s.themeMode === "system"
          ? msg("Soviff follows the system and switches between the two themes you pick below.")
          : undefined}
      >
        <SettingsSegmentedControl
          ariaLabel={msg("Color mode")}
          value={s.themeMode}
          onChange={(themeMode) => void updateSettings({ themeMode })}
          options={themeModes.map(([value, name]) => ({ value, label: msg(name) }))}
        />
      </SettingRow>
      {themeGroups.map(([scheme, title]) => (
        <div key={scheme} id={scheme + "-theme"} role="group" aria-label={msg(title)} className="py-3">
          <h3 className="settings-label mb-2">{msg(title)}</h3>
          <div className="theme-choices">
            {appThemes.filter((theme) => theme.scheme === scheme).map((theme) => {
              const selected = (scheme === "light" ? s.lightTheme : s.darkTheme) === theme.id;
              return (
                <button key={theme.id} type="button" aria-pressed={selected} onClick={() => choose(theme)}>
                  <span className="theme-thumbnail" data-scheme={theme.id} aria-hidden="true">
                    <span>
                      <span><i /><i /><i /><i /></span>
                      <span><i /><i /><i /><i /><i /><i /></span>
                    </span>
                  </span>
                  <span className="mt-2 flex h-4 items-center justify-between gap-1 text-left text-xs">
                    <span className="truncate">{msg(theme.name)}</span>
                    {selected && <CheckCircle2 className="size-4 shrink-0 text-primary" />}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </SettingsGroup>
  );
}

export function StatusBarProviders() {
  const { settings, updateSettings } = useSettingsStore();
  const selected = settings.headerProviders;
  return (
    <SettingRow
      name="Status bar providers"
      value={selected.join(",")}
      onSave={() => updateSettings({ headerProviders: [] })}
    >
      {Object.entries(usageProviderNames).map(([id, name]) => {
        const chosen = selected.includes(id);
        return (
          <Button
            key={id}
            type="button"
            size="sm"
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
    headerProviders,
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
      return { id, top, windows: [top], used: top.usedPercent };
    });
  const { visible } = headerQuotas(rows, "codex", headerProviders);
  const indicators = {
    awake: Coffee,
    blame: GitCommitHorizontal,
    resources: MemoryStick,
    ports: Plug,
    activity: Activity,
    "cli-updates": Download,
  };
  return (
    <div className="settings-sample flex flex-wrap items-center justify-between gap-3 text-xs" role="img" aria-label={msg("Status bar preview")}>
      <div className="usage-preview" data-format={usageDetailed ? "full" : "bar"}>
        {visible.length ? (
          <UsageStrip rows={visible} detail={usageDetailed} format={usageDetailed ? "full" : "bar"} remaining={usageRemaining} now={now} />
        ) : msg("Usage")}
      </div>
      <span className="flex items-center gap-2.5 text-muted-foreground">
        {Object.entries(indicators).map(([id, Icon]) =>
          !hidden?.includes(id) && (id !== "cli-updates" || checkAgentCliUpdates) &&
          <Icon key={id} data-indicator={id} className="size-3.5" />,
        )}
      </span>
    </div>
  );
}

export function EditorPreview() {
  const s = useSettingsStore((state) => state.settings);
  const typography = editorTypography(s, "editor");
  return (
    <pre
      className="settings-sample settings-editor-preview overflow-auto"
      style={{
        ...typography,
        lineHeight: typography.lineHeight + "px",
        whiteSpace: s.editorWordWrap ? "pre-wrap" : "pre",
      }}
    >
      <span style={{ color: "var(--editor-keyword)" }}>const</span> pageSize = <span style={{ color: "var(--editor-number)" }}>50</span>;{"\n"}
      <span style={{ color: "var(--editor-keyword)" }}>return</span> <span style={{ color: "var(--editor-function)" }}>paginate</span>(results, pageSize);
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
          fontSize: "var(--chat-font-size)",
          lineHeight: "var(--chat-line-height)",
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
