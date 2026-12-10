import { msg } from "../../../shared/i18n/use-translate";
import { useState } from "react";
import { Plus } from "lucide-react";
import {
  useSettingsStore,
  type MCPServer,
} from "../../../entities/settings/model/settings-store";
import { Button } from "../../../shared/ui/button";
import { SettingsGroup } from "./SettingsGroup";
import { SettingRow } from "./SettingRow";

function replaceAt<T>(list: T[], index: number, item: T | null) {
  const next = [...list];
  if (item === null) next.splice(index, 1);
  else next[index] = item;
  return next;
}

function readEnvironment(value: string) {
  const pairs = value
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => {
      const index = line.indexOf("=");
      if (index < 1 || !line.slice(0, index).trim())
        throw new Error(msg("Expected KEY=value"));
      return [line.slice(0, index).trim(), line.slice(index + 1)];
    });
  return Object.fromEntries(pairs) as Record<string, string>;
}

export function MCPServers() {
  const servers = useSettingsStore((s) => s.settings.mcpServers);
  const update = useSettingsStore((s) => s.updateSettings);
  const [draft, setDraft] = useState<MCPServer | null>(null);
  const [saving, setSaving] = useState(false);
  const [environment, setEnvironment] = useState("");
  const [error, setError] = useState("");
  const rows = draft ? [...servers, draft] : servers;
  async function addServer() {
    if (!draft || saving) return;
    setSaving(true);
    setError("");
    try {
      const env = readEnvironment(environment);
      const current = useSettingsStore.getState().settings.mcpServers;
      if (await update({ mcpServers: [...current, { ...draft, env }] }))
        setDraft(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }
  async function change(i: number, patch: Partial<MCPServer> | null) {
    const item = patch === null ? null : { ...rows[i], ...patch };
    if (i === servers.length) {
      setDraft(item);
      return;
    }
    const current = useSettingsStore.getState().settings.mcpServers;
    return update({ mcpServers: replaceAt(current, i, item) });
  }
  return (
    <>
      <SettingsGroup
        id="mcp-configuration"
        title={msg("Servers")}
        action={
          <Button
            size="sm"
            variant="outline"
            disabled={!!draft}
            onClick={() => {
              setEnvironment("");
              setError("");
              setDraft({
                name: "",
                command: "",
                args: [],
                env: {},
                enabled: true,
              });
            }}
          >
            <Plus />{msg(" Add server")}</Button>
        }
      >
        {!rows.length && (
          <p className="py-3 text-sm text-muted-foreground">{msg("No MCP servers configured.")}</p>
        )}
      </SettingsGroup>
      {rows.map((server, i) => (
        <SettingsGroup key={i} title={server.name || msg("New server")}>
          <SettingRow
            name="Server name"
            commitOnChange={i === servers.length}
            value={server.name}
            onSave={(name) => change(i, { name })}
          />
          <SettingRow
            name="Server command"
            commitOnChange={i === servers.length}
            value={server.command}
            onSave={(command) => change(i, { command })}
          />
          <SettingRow
            name="Server arguments"
            commitOnChange={i === servers.length}
            detail={msg("One argument per line.")}
            multiline
            value={(server.args || []).join("\n")}
            onSave={(v) => change(i, { args: v ? v.split("\n") : [] })}
          />
          <SettingRow
            name="Server environment"
            commitOnChange={i === servers.length}
            detail={msg("One KEY=value pair per line.")}
            multiline
            value={
              i === servers.length
                ? environment
                : Object.entries(server.env || {})
                    .map(([key, value]) => `${key}=${value}`)
                    .join("\n")
            }
            onSave={(value) => {
              if (i === servers.length) {
                setEnvironment(value);
                setError("");
                return Promise.resolve();
              }
              return change(i, { env: readEnvironment(value) });
            }}
          />
          <SettingRow
            name="Enabled"
            value={server.enabled}
            onSave={(v) => change(i, { enabled: v === "true" })}
          />
          {i === servers.length && error && (
            <p role="alert" className="py-2 text-sm text-destructive">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2 border-t border-border py-3">
            {i === servers.length ? (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setDraft(null)}
                  disabled={saving}
                >
                  {msg("Cancel")}
                </Button>
                <Button
                  size="sm"
                  disabled={
                    saving || !draft?.name.trim() || !draft.command.trim()
                  }
                  onClick={() => void addServer()}
                >
                  {msg("Save server")}
                </Button>
              </>
            ) : (
              <Button
                size="sm"
                variant="outline"
                onClick={() => void change(i, null)}
              >
                {msg("Remove server")}
              </Button>
            )}
          </div>
        </SettingsGroup>
      ))}
    </>
  );
}
