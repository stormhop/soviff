import { msg } from "../../../shared/i18n/use-translate";
import { useEffect, useState } from "react";
import { Plus, Server } from "lucide-react";
import {
  useSettingsStore,
  type MCPServer,
} from "../../../entities/settings/model/settings-store";
import { Button } from "../../../shared/ui/button";
import { SettingsEmpty, SettingsGroup } from "./SettingsGroup";
import { SettingRow } from "./SettingRow";
import { FoundServers, ServerCheck } from "./FoundServers";
import { useMCPChecks } from "./mcp-api";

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

function isRemote(server: MCPServer) {
  return server.transport === "http" || server.transport === "sse";
}

export function MCPServers({ target }: { target?: string }) {
  const servers = useSettingsStore((s) => s.settings.mcpServers);
  const update = useSettingsStore((s) => s.updateSettings);
  const [draft, setDraft] = useState<MCPServer | null>(null);
  const [saving, setSaving] = useState(false);
  const [environment, setEnvironment] = useState("");
  const [error, setError] = useState("");
  const { checks, check, forget } = useMCPChecks();
  const rows = draft ? [...servers, draft] : servers;
  useEffect(() => {
    if (!servers.length && target?.startsWith("server-")) {
      setDraft(current => current ?? { name: "", command: "", args: [], env: {}, enabled: true });
    }
  }, [target, servers.length]);
  async function addServer() {
    if (!draft || saving) return;
    setSaving(true);
    setError("");
    try {
      const values = readEnvironment(environment);
      const remote = isRemote(draft);
      const current = useSettingsStore.getState().settings.mcpServers;
      const server = remote
        ? { ...draft, command: "", args: [], env: {}, headers: values }
        : { ...draft, url: "", headers: {}, env: values };
      if (await update({ mcpServers: [...current, server] })) {
        setDraft(null);
        void check(server.name);
      }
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
    forget(rows[i].name);
    const current = useSettingsStore.getState().settings.mcpServers;
    return update({ mcpServers: replaceAt(current, i, item) });
  }
  const empty = !rows.length;
  const addButton = (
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
      <Plus />
      {msg(" Add server")}
    </Button>
  );
  return (
    <>
      <SettingsGroup
        id="mcp-configuration"
        title={msg("Servers")}
        action={!empty && addButton}
      >
        {empty && (
          <SettingsEmpty icon={<Server className="size-5" />}>
            {msg("No MCP servers configured.")}
            {addButton}
          </SettingsEmpty>
        )}
      </SettingsGroup>
      <FoundServers servers={servers} onImported={(names) => names.forEach((name) => void check(name))} />
      {rows.map((server, i) => (
        <SettingsGroup key={i} title={server.name || msg("New server")}>
          <SettingRow
            name="Server name"
            anchor={i ? "server-name-" + i : undefined}
            commitOnChange={i === servers.length}
            value={server.name}
            onSave={(name) => change(i, { name })}
          />
          {i === servers.length && (
            <SettingRow
              name="Server connection"
              segmented
              options={[["stdio", "Command"], ["http", "HTTP"], ["sse", "SSE"]]}
              value={server.transport || "stdio"}
              onSave={(transport) => change(i, { transport })}
            />
          )}
          {isRemote(server) && (
            <SettingRow
              name="Server address"
              anchor={i ? "server-address-" + i : undefined}
              commitOnChange={i === servers.length}
              placeholder="https://"
              value={server.url || ""}
              onSave={(url) => change(i, { url })}
            />
          )}
          {!isRemote(server) && <SettingRow
            name="Server command"
            anchor={i ? "server-command-" + i : undefined}
            commitOnChange={i === servers.length}
            value={server.command}
            onSave={(command) => change(i, { command })}
          />}
          {!isRemote(server) && <SettingRow
            name="Server arguments"
            anchor={i ? "server-arguments-" + i : undefined}
            commitOnChange={i === servers.length}
            detail={msg("One argument per line.")}
            multiline
            value={(server.args || []).join("\n")}
            onSave={(v) => change(i, { args: v ? v.split("\n") : [] })}
          />}
          <SettingRow
            name={isRemote(server) ? "Server headers" : "Server environment"}
            anchor={i ? (isRemote(server) ? "server-headers-" : "server-environment-") + i : undefined}
            commitOnChange={i === servers.length}
            detail={msg("One KEY=value pair per line.")}
            multiline
            value={
              i === servers.length
                ? environment
                : Object.entries((isRemote(server) ? server.headers : server.env) || {})
                    .map(([key, value]) => `${key}=${value}`)
                    .join("\n")
            }
            onSave={(value) => {
              if (i === servers.length) {
                setEnvironment(value);
                setError("");
                return Promise.resolve();
              }
              return change(i, isRemote(server) ? { headers: readEnvironment(value) } : { env: readEnvironment(value) });
            }}
          />
          <SettingRow
            name="Enabled"
            anchor={i ? "enabled-" + i : undefined}
            value={server.enabled}
            onSave={(v) => change(i, { enabled: v === "true" })}
          />
          {i < servers.length && (
            <ServerCheck name={server.name} result={checks[server.name]} onCheck={() => void check(server.name)} />
          )}
          {i === servers.length && error && (
            <p role="alert" className="py-2 text-sm text-destructive">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2 py-3">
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
                    saving || !draft?.name.trim() || !(isRemote(draft) ? draft.url : draft.command)?.trim()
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
                className="text-destructive hover:text-destructive"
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
