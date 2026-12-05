import { msg } from "../../../shared/i18n/use-translate";
import { useState } from "react";
import { Plus } from "lucide-react";
import {
  useSettingsStore,
  type MCPServer,
  type PermissionRule,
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

export function Permissions({ repo }: { repo: string }) {
  const permissions = useSettingsStore((s) => s.settings.permissions);
  const update = useSettingsStore((s) => s.updateSettings);
  const [draft, setDraft] = useState<PermissionRule | null>(null);
  const [saving, setSaving] = useState(false);
  const rules = draft ? [...permissions.rules, draft] : permissions.rules;
  async function addRule() {
    if (!draft || saving) return;
    setSaving(true);
    try {
      const current = useSettingsStore.getState().settings.permissions;
      if (
        await update({
          permissions: { ...current, rules: [...current.rules, draft] },
        })
      )
        setDraft(null);
    } finally {
      setSaving(false);
    }
  }
  async function change(index: number, patch: Partial<PermissionRule> | null) {
    const item = patch === null ? null : { ...rules[index], ...patch };
    if (index === permissions.rules.length) {
      setDraft(item);
      return;
    }
    const current = useSettingsStore.getState().settings.permissions;
    return update({
      permissions: {
        ...current,
        rules: replaceAt(current.rules, index, item),
      },
    });
  }
  return (
    <>
      <SettingsGroup title={msg("Tool defaults")}>
        {(["allowedTools", "disallowedTools"] as const).map((key) => (
          <SettingRow
            key={key}
            name={
              key === "allowedTools"
                ? "Allowed without asking"
                : "Always blocked"
            }
            detail={msg("Enter one tool name per line.")}
            multiline
            value={permissions[key].join("\n")}
            onSave={(v) =>
              update({
                permissions: {
                  ...permissions,
                  [key]: v
                    .split("\n")
                    .map((line) => line.trim())
                    .filter(Boolean),
                },
              })
            }
          />
        ))}
      </SettingsGroup>
      <SettingsGroup
        id="permission-rules"
        title={msg("Permission rules")}
        action={
          <Button
            size="sm"
            variant="outline"
            disabled={!!draft}
            onClick={() =>
              setDraft({
                pattern: "",
                tool: "Bash",
                scope: repo ? "project" : "all",
                project: repo,
                action: "ask",
              })
            }
          >
            <Plus />{msg(" Add rule")}</Button>
        }
      >
        {!rules.length && (
          <p className="py-3 text-sm text-muted-foreground">{msg("No permission rules configured.")}</p>
        )}
      </SettingsGroup>
      {rules.map((rule, i) => (
        <SettingsGroup
          title={
            i === permissions.rules.length
              ? msg("New rule")
              : rule.tool || msg("Tool rule")
          }
          key={i}
        >
          <SettingRow
            name="Rule pattern"
            commitOnChange={i === permissions.rules.length}
            value={rule.pattern}
            onSave={(pattern) => change(i, { pattern })}
          />
          <SettingRow
            name="Tool"
            commitOnChange={i === permissions.rules.length}
            value={rule.tool}
            onSave={(tool) => change(i, { tool })}
          />
          <SettingRow
            name="Rule action"
            options={[
              ["ask", "Ask"],
              ["allow", "Allow"],
              ["deny", "Deny"],
            ]}
            value={rule.action}
            onSave={(action) =>
              change(i, { action: action as PermissionRule["action"] })
            }
          />
          <SettingRow
            name="Rule scope"
            options={[
              ["all", "All projects"],
              ...(repo || rule.project ? [["project", "Project"]] : []),
            ]}
            value={rule.scope}
            onSave={(scope) =>
              change(i, {
                scope: scope as PermissionRule["scope"],
                project: scope === "project" ? rule.project || repo : "",
              })
            }
          />
          <SettingRow
            name="Provider"
            commitOnChange={i === permissions.rules.length}
            value={rule.provider}
            onSave={(provider) => change(i, { provider })}
          />
          <div className="flex justify-end gap-2 border-t border-border py-3">
            {i === permissions.rules.length ? (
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
                    saving || !draft?.tool.trim() || !draft.pattern.trim()
                  }
                  onClick={() => void addRule()}
                >
                  {msg("Save rule")}
                </Button>
              </>
            ) : (
              <Button
                size="sm"
                variant="outline"
                onClick={() => void change(i, null)}
              >
                {msg("Remove rule")}
              </Button>
            )}
          </div>
        </SettingsGroup>
      ))}
    </>
  );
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
