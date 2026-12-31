import { useState } from "react";
import { FileLock, Plus, ShieldBan, Terminal, Trash2 } from "lucide-react";
import { useProjectsStore } from "../../../entities/project/model/projects-store";
import { useSettingsStore, type PermissionRule } from "../../../entities/settings/model/settings-store";
import { msg } from "../../../shared/i18n/use-translate";
import { Button } from "../../../shared/ui/button";
import { Input } from "../../../shared/ui/input";
import { SelectField } from "../../../shared/ui/select";
import { SettingsEmpty, SettingsGroup } from "./SettingsGroup";

const source = "user";

export function AgentRules() {
  const permissions = useSettingsStore((s) => s.settings.permissions);
  const update = useSettingsStore((s) => s.updateSettings);
  const projects = useProjectsStore((s) => s.byId);
  const [tool, setTool] = useState("Bash");
  const [pattern, setPattern] = useState("");
  const [project, setProject] = useState("");
  const [busy, setBusy] = useState(false);
  const rules = permissions.rules.filter((rule) => rule.source === source);
  const value = pattern.trim();
  const invalid = /[(),]/.test(value);
  const duplicate = rules.some((rule) => rule.tool === tool && rule.pattern === value && (rule.project ?? "") === project);
  const projectNames = Object.fromEntries(Object.values(projects).map((item) => [item.path, item.displayName]));

  async function save(change: (current: PermissionRule[]) => PermissionRule[]) {
    setBusy(true);
    try {
      const current = useSettingsStore.getState().settings.permissions;
      return await update({ permissions: { ...current, rules: change(current.rules) } });
    } finally {
      setBusy(false);
    }
  }
  async function add() {
    if (!value || invalid || duplicate || busy) return;
    const rule: PermissionRule = {
      tool,
      pattern: value,
      action: "deny",
      scope: project ? "project" : "all",
      source,
      ...(project && { project }),
    };
    if (await save((current) => [rule, ...current])) setPattern("");
  }

  return (
    <SettingsGroup
      id="agent-rules"
      title={msg("Agent rules")}
      description={msg("Soviff blocks these commands and file changes in every access mode, including Full access.")}
    >
      <form
        className="flex flex-wrap items-center gap-2 py-3"
        onSubmit={(event) => {
          event.preventDefault();
          void add();
        }}
      >
        <SelectField
          aria-label={msg("Rule type")}
          size="sm"
          className="w-36"
          value={tool}
          onValueChange={setTool}
          options={[
            { value: "Bash", label: msg("Command") },
            { value: "Write", label: msg("File or folder") },
          ]}
        />
        <Input
          aria-label={msg("Rule pattern")}
          aria-invalid={invalid || undefined}
          className="min-w-40 flex-1 font-mono text-xs"
          placeholder={tool === "Bash" ? "git push" : ".env"}
          value={pattern}
          onChange={(event) => setPattern(event.target.value)}
        />
        <SelectField
          aria-label={msg("Rule scope")}
          size="sm"
          className="w-44"
          value={project}
          onValueChange={setProject}
          options={[
            { value: "", label: msg("All projects") },
            ...Object.values(projects).filter((item) => !item.task).map((item) => ({ value: item.path, label: item.displayName })),
          ]}
        />
        <Button type="submit" size="sm" variant="outline" disabled={!value || invalid || duplicate || busy}>
          <Plus />
          {msg("Add rule")}
        </Button>
      </form>
      {invalid && (
        <p role="alert" className="pb-3 text-xs text-destructive">
          {msg("Patterns cannot contain commas or parentheses.")}
        </p>
      )}
      {rules.length ? (
        <ul aria-label={msg("Agent rules")} className="divide-y divide-border border-t border-border">
          {rules.map((rule) => (
            <li key={[rule.tool, rule.pattern, rule.project].join(":")} className="flex min-w-0 items-center gap-2 py-2 text-xs">
              {rule.tool === "Bash" ? <Terminal className="size-3.5 shrink-0" /> : <FileLock className="size-3.5 shrink-0" />}
              <code className="min-w-0 flex-1 truncate">{rule.pattern}</code>
              <span className="max-w-44 truncate text-muted-foreground">
                {rule.project ? projectNames[rule.project] ?? rule.project : msg("All projects")}
              </span>
              <Button
                size="icon-xs"
                variant="ghost-muted-destructive"
                disabled={busy}
                aria-label={msg("Remove rule {{pattern}}", { pattern: rule.pattern })}
                onClick={() => void save((current) => current.filter((item) => item !== rule && JSON.stringify(item) !== JSON.stringify(rule)))}
              >
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <SettingsEmpty icon={<ShieldBan className="size-5" />}>{msg("No rules yet.")}</SettingsEmpty>
      )}
      <p className="border-t border-border py-3 text-xs text-muted-foreground">
        {msg("“git push” also blocks “git push origin main” and chained commands. Use * for any text and ** for nested folders. File rules cover edits made with agent tools; a script or a shell command can still change the file. Codex runs commands it considers read-only without asking Soviff, and in Auto mode it asks you about the rest while rules apply.")}
      </p>
    </SettingsGroup>
  );
}
