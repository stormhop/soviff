import { useEffect, useState, type ReactNode } from "react";
import { SettingsSegmentedControl } from "./SettingsSegmentedControl";
import { Input } from "../../../shared/ui/input";
import { Switch } from "../../../shared/ui/switch";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "../../../shared/ui/select";
import { api } from "../../../shared/api/client";
import { rowId } from "./settings-navigation";

export const descriptions: Record<string, string> = {
  "Default home page": "Open a localhost HTTP or HTTPS URL in new tabs. Leave empty for a blank tab.",
  "Link routing": "Choose where chat and terminal links to localhost open. External sites open in your system browser.",
  "Search command or keys":
    "Keyboard bindings, modified, conflicts, unassigned",
  "GitHub CLI": "GitHub authentication status",
  "MCP configuration":
    "Model Context Protocol servers, arguments and environment",
  "Agent permissions":
    "Default mode for new chats. Existing chats keep their mode.",
  "Generated chat titles": "Name chats from the first prompt.",
  "Folder trust prompt": "Ask before starting an agent in a new folder.",
  "Inactive for days": "Count from the last workspace activity.",
  "Workspace directory": "Parent folder for new worktrees.",
  "Usage data": "Hunklo runs locally and does not send usage telemetry.",
  "Refresh local base":
    "Fetch the latest base branch before creating a worktree.",
  "Push after commit": "Default for the commit button.",
  "Retry transient errors":
    "Retry temporary provider failures up to two times.",
  "Turn completed": "Alert when an agent finishes a turn.",
  "Approval needed": "Alert when an agent is waiting for your decision.",
};

type Props = {
  name: string;
  detail?: string;
  value?: string | boolean;
  children?: ReactNode;
  options?: string[][];
  segmented?: boolean;
  path?: boolean;
  multiline?: boolean;
  onSave?: (value: string) => Promise<unknown>;
};

export function SettingRow({
  name,
  detail = descriptions[name],
  value = "",
  children,
  options,
  segmented,
  path,
  multiline,
  onSave,
}: Props) {
  const [draft, setDraft] = useState(String(value));
  const [error, setError] = useState("");
  useEffect(() => setDraft(String(value)), [value]);
  async function save(next: string) {
    try {
      if ((await onSave?.(next)) === false)
        throw new Error("Could not save setting");
      setError("");
    } catch (e) {
      setError(String(e));
    }
  }
  const input = {
    className: "w-52 max-w-full",
    "aria-label": name,
    value: draft,
    onChange: (
      event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
    ) => setDraft(event.target.value),
    onBlur: () => {
      if (draft !== String(value)) void save(draft);
    },
  };
  return (
    <div id={rowId(name)} className="settings-field">
      <div data-settings-row="" className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-2 ${detail ? "py-3" : "py-2"}`}>
        <div className="min-w-0 grow basis-32 space-y-1">
          <div className="text-sm font-medium leading-none">{name}</div>
          {detail && <div className="text-xs text-muted-foreground">{detail}</div>}
        </div>
        {children ??
          (typeof value === "boolean" ? (
            <Switch
              aria-label={name}
              checked={value}
              onCheckedChange={(next) => void save(String(next))}
            />
          ) : options ? (
            segmented ? (
              <SettingsSegmentedControl ariaLabel={name}
                value={String(value)}
                options={options.map(([value, label]) => ({ value, label }))}
                onChange={(next) => void save(next)}
              />
            ) : (
              <Select value={"option:" + value} onValueChange={next => void save(next.slice(7))}>
                <SelectTrigger aria-label={name} size="sm"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {options.map(([id, label]) => <SelectItem key={id} value={"option:" + id}>{label}</SelectItem>)}
                </SelectContent>
              </Select>
            )
          ) : onSave ? (
            <>
              {multiline ? (
                <textarea {...input} />
              ) : (
                <Input
                  {...input}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                  }}
                />
              )}
              {path && (
                <button
                  className="btn"
                  onClick={async () => {
                    try {
                      const folder = await api<string>("pick");
                      if (folder) await save(folder);
                    } catch (e) {
                      setError(String(e));
                    }
                  }}
                >
                  Choose…
                </button>
              )}
            </>
          ) : null)}
      </div>
      {error && (
        <div role="alert" className="set-error">
          {error}
        </div>
      )}
    </div>
  );
}
