import { useState } from "react";
import {
  useSettingsStore,
  type MCPServer,
  type PermissionRule,
} from "../../../entities/settings/model/settings-store";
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
  const rules = draft ? [...permissions.rules, draft] : permissions.rules;
  async function change(index: number, patch: Partial<PermissionRule> | null) {
    const item = patch === null ? null : { ...rules[index], ...patch };
    const adding = index === permissions.rules.length;
    if (adding && (!item || !item.tool.trim() || !item.pattern.trim())) {
      setDraft(item);
      return;
    }
    if (adding) setDraft(null);
    const ok = await update({
      permissions: {
        ...permissions,
        rules: replaceAt(permissions.rules, index, item),
      },
    });
    if (!ok && adding) setDraft(item);
    return ok;
  }
  return (
    <>
      {(["allowedTools", "disallowedTools"] as const).map((key) => (
        <SettingRow
          key={key}
          name={
            key === "allowedTools" ? "Allowed without asking" : "Always blocked"
          }
          detail="Enter one tool name per line."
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
      <div id="permission-rules" className="section-heading-row">
        <h2>Permission rules</h2>
        <button
          className="btn"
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
          Add rule
        </button>
      </div>
      {!rules.length && <p>No permission rules</p>}
      {rules.map((rule, i) => (
        <fieldset className="settings-editor" key={i}>
          <legend>{rule.tool || "Tool rule"}</legend>
          <SettingRow
            name="Rule pattern"
            value={rule.pattern}
            onSave={(pattern) => change(i, { pattern })}
          />
          <SettingRow
            name="Tool"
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
                project: scope === "project" ? repo : "",
              })
            }
          />
          <SettingRow
            name="Provider"
            value={rule.provider}
            onSave={(provider) => change(i, { provider })}
          />
          <button className="btn" onClick={() => void change(i, null)}>
            Remove rule
          </button>
        </fieldset>
      ))}
    </>
  );
}

export function MCPServers() {
  const servers = useSettingsStore((s) => s.settings.mcpServers);
  const update = useSettingsStore((s) => s.updateSettings);
  const [draft, setDraft] = useState<MCPServer | null>(null);
  const rows = draft ? [...servers, draft] : servers;
  async function change(i: number, patch: Partial<MCPServer> | null) {
    const item = patch === null ? null : { ...rows[i], ...patch };
    const adding = i === servers.length;
    if (adding && (!item || !item.name.trim() || !item.command.trim())) {
      setDraft(item);
      return;
    }
    if (adding) setDraft(null);
    const ok = await update({ mcpServers: replaceAt(servers, i, item) });
    if (!ok && adding) setDraft(item);
    return ok;
  }
  return (
    <>
      <div id="mcp-configuration" className="section-heading-row">
        <span>Model Context Protocol servers for new chats</span>
        <button
          className="btn"
          disabled={!!draft}
          onClick={() =>
            setDraft({
              name: "",
              command: "",
              args: [],
              env: {},
              enabled: true,
            })
          }
        >
          Add server
        </button>
      </div>
      {!rows.length && <p>No MCP servers configured</p>}
      {rows.map((server, i) => (
        <fieldset key={i} className="settings-editor">
          <legend>{server.name || "New server"}</legend>
          <SettingRow
            name="Server name"
            value={server.name}
            onSave={(name) => change(i, { name })}
          />
          <SettingRow
            name="Server command"
            value={server.command}
            onSave={(command) => change(i, { command })}
          />
          <SettingRow
            name="Server arguments"
            detail="One argument per line."
            multiline
            value={(server.args || []).join("\n")}
            onSave={(v) => change(i, { args: v ? v.split("\n") : [] })}
          />
          <SettingRow
            name="Server environment"
            detail="One KEY=value pair per line."
            multiline
            value={Object.entries(server.env || {})
              .map(([k, v]) => k + "=" + v)
              .join("\n")}
            onSave={(v) => {
              const env: Record<string, string> = {};
              for (const line of v.split("\n").filter(Boolean)) {
                const i = line.indexOf("=");
                if (i < 1) throw Error("Expected KEY=value");
                env[line.slice(0, i)] = line.slice(i + 1);
              }
              return change(i, { env });
            }}
          />
          <SettingRow
            name="Enabled"
            value={server.enabled}
            onSave={(v) => change(i, { enabled: v === "true" })}
          />
          <button className="btn" onClick={() => void change(i, null)}>
            Remove server
          </button>
        </fieldset>
      ))}
    </>
  );
}
