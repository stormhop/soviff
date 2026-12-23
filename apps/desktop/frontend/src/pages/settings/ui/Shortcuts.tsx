import { formatKeys, osPlatform } from "../../../app/platform";
import { msg } from "../../../shared/i18n/use-translate";
import { Search, Plus, X, RotateCcw } from "lucide-react";
import { Button } from "../../../shared/ui/button";
import { Input } from "../../../shared/ui/input";
import { useState } from "react";
import {
  commandRegistry,
  resolveCommandTitle,
  readCommandContext,
} from "../../../shared/commands";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { SettingRow } from "./SettingRow";
import { SettingsGroup } from "./SettingsGroup";

export function shortcutConflicts(
  bindings: { id: string; keys: string[][] }[],
) {
  const owners = new Map<string, Set<string>>();
  for (const { id, keys } of bindings)
    for (const chord of keys) {
      const key = chord
        .map((k) => osPlatform === "win" && k === "mod" ? "ctrl" : k.toLowerCase())
        .sort()
        .join("+");
      const set = owners.get(key) ?? new Set();
      set.add(id);
      owners.set(key, set);
    }
  return new Set(
    [...owners.values()]
      .filter((set) => set.size > 1)
      .flatMap((set) => [...set]),
  );
}

export function Shortcuts() {
  const settings = useSettingsStore((s) => s.settings);
  const update = useSettingsStore((s) => s.updateSettings);
  const [query, search] = useState("");
  const [filter, select] = useState("All");
  const [failure, setFailure] = useState("");
  const [record, setRecord] = useState("");
  const commands = commandRegistry
    .list()
    .map((cmd) => ({
      id: cmd.id,
      title: resolveCommandTitle(cmd, readCommandContext()),
      keys: [
        ...(cmd.shortcut ? [cmd.shortcut] : []),
        ...(cmd.altShortcuts || []),
      ],
    }));
  const conflicts = shortcutConflicts(commands);
  const filters: Record<string, (command: (typeof commands)[number]) => boolean> = {
    All: () => true,
    Modified: c => c.id in settings.shortcutOverrides,
    Unassigned: c => !c.keys.length,
    Conflicts: c => conflicts.has(c.id),
  };
  const visible = commands.filter(c =>
    filters[filter](c) && [c.title, ...c.keys.map(k => k.join("+") + " " + formatKeys(k))].join(" ").toLowerCase().includes(query.toLowerCase()));
  async function save(id: string, keys?: string[][]) {
    const shortcutOverrides = { ...settings.shortcutOverrides };
    if (keys) shortcutOverrides[id] = keys;
    else delete shortcutOverrides[id];
    const ok = await update({ shortcutOverrides });
    setFailure(ok ? "" : id);
  }
  return (
    <>
      <SettingsGroup title={msg("Terminal")}>
      <SettingRow
        name="Shortcuts in terminal"
        value={settings.terminalShortcutPolicy}
        options={[
          ["terminal-first", "Terminal first"],
          ["soviff-first", "Soviff first"],
        ]}
        segmented
        onSave={(terminalShortcutPolicy) => update({ terminalShortcutPolicy })}
      />
      </SettingsGroup>
      <SettingsGroup title={msg("Shortcuts")}>
      <div className="shortcut-layout">
        <aside id="search-command-or-keys" className="flex flex-col gap-5">
          <div className="space-y-2">
            <label htmlFor="shortcut-filter-search" className="settings-label">{msg("Find shortcuts")}</label>
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input id="shortcut-filter-search" inset="leadingIcon" aria-label={msg("Search command or keys")} placeholder={msg("Command or keys")} value={query} onChange={event => search(event.target.value)} />
            </div>
          </div>
          <nav aria-label={msg("Shortcut status filters")} className="space-y-2">
            <p className="text-2xs font-semibold tracking-[0.05em] text-muted-foreground uppercase">{msg("Status")}</p>
            <div className="grid gap-1">{Object.entries(filters).map(([name, matches]) =>
              <button type="button" key={name} aria-pressed={filter === name} className={`flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs ${filter === name ? "bg-accent font-medium text-accent-foreground" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground"}`} onClick={() => select(name)}>
                {msg(name)}<span className="text-2xs tabular-nums">{commands.filter(matches).length}</span>
              </button>)}</div>
          </nav>
        </aside>
        <div className="min-w-0">
        {visible.map((c) => (
          <SettingRow
            key={c.id}
            anchor={"shortcut-" + c.id}
            name={c.title}
            detail={conflicts.has(c.id) ? msg("Conflicting shortcut") : undefined}
          >
            {failure === c.id && (
              <span role="alert">{msg("Could not save shortcut")}</span>
            )}
            {c.keys.map((k) => (
              <kbd key={k.join("+")}>{formatKeys(k)}</kbd>
            ))}
            <Button variant="ghost" size={record === c.id ? "sm" : "icon-xs"}
              aria-label={msg("Record shortcut for {{v0}}", { v0: c.title })}
              onClick={(event) => {
                event.currentTarget.focus();
                setRecord(c.id);
              }}
              onBlur={() => setRecord("")}
              onKeyDown={(e) => {
                if (record !== c.id || e.nativeEvent.isComposing || (osPlatform === "win" && (e.metaKey || e.getModifierState("AltGraph")))) return;
                e.preventDefault();
                e.stopPropagation();
                if (e.key === "Escape") {
                  setRecord("");
                  return;
                }
                if (["Meta", "Control", "Shift", "Alt"].includes(e.key)) return;
                const chord = [
                  ...(e.metaKey || (osPlatform === "win" && e.ctrlKey) ? ["mod"] : e.ctrlKey ? ["ctrl"] : []),
                  ...(e.shiftKey ? ["shift"] : []),
                  ...(e.altKey ? ["alt"] : []),
                  e.key.toLowerCase(),
                ];
                if (
                  !c.keys.some(
                    (keys) =>
                      formatKeys(keys).toLowerCase() ===
                      formatKeys(chord).toLowerCase(),
                  )
                )
                  void save(c.id, [...c.keys, chord]);
                setRecord("");
              }}
            >
              {record === c.id ? msg("Press keys…") : <Plus />}
            </Button>
            {c.keys.length > 0 && (
              <Button size="icon-xs" variant="ghost" aria-label={msg("Disable shortcut for {{v0}}", { v0: c.title })} onClick={() => void save(c.id, [])}><X /></Button>
            )}
            {c.id in settings.shortcutOverrides && (
              <Button size="icon-xs" variant="ghost" aria-label={msg("Reset shortcut for {{v0}}", { v0: c.title })} onClick={() => void save(c.id)}><RotateCcw /></Button>
            )}
          </SettingRow>
        ))}
        {!visible.length && <p className="py-3 text-xs text-muted-foreground">{msg("No matching shortcuts")}</p>}
        </div>
      </div>
      </SettingsGroup>
    </>
  );
}
