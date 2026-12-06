import { msg } from "../../../shared/i18n/use-translate";
import { useEffect, useId, useState, type ReactNode } from "react";
import { SettingsSegmentedControl } from "./SettingsSegmentedControl";
import { Button } from "../../../shared/ui/button";
import { Textarea } from "../../../shared/ui/textarea";
import { Input } from "../../../shared/ui/input";
import { Switch } from "../../../shared/ui/switch";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "../../../shared/ui/select";
import { api } from "../../../shared/api/client";
import { rowId } from "./settings-navigation";

export const descriptions: Record<string, string> = {
  "Default home page":
    "Open a localhost HTTP or HTTPS URL in new tabs. Leave empty for a blank tab.",
  "Link routing":
    "Choose where chat and terminal links to localhost open. External sites open in your system browser.",
  "Search command or keys":
    "Keyboard bindings, modified, conflicts, unassigned",
  "GitHub CLI": "GitHub authentication status",
  "MCP configuration":
    "Model Context Protocol servers, arguments and environment",
  "Agent permissions":
    "Default mode for new chats. Existing chats keep their mode.",
  "Generated chat titles": "Name chats from the first prompt.",
  "Trust the folder when Hunklo starts an agent":
    "Automatically trust project settings and hooks. Turn off to let agents ask for unconfirmed folders.",
  "Inactive for days": "Count from the last workspace activity.",
  "Workspace directory": "Parent folder for new worktrees.",
  "Preview tabs": "Reuse a preview tab when opening files with a single click.",
  "Cycle tabs in": "Choose which order Ctrl+Tab uses to switch tabs.",
  "Confirm closing pinned tabs": "Ask before closing a pinned tab.",
  "Ask before closing running terminals":
    "Ask before closing terminal tabs with running processes.",
  "Default diff view": "Choose the default layout for file diffs.",
  "Show whitespace in diffs": "Show tabs and spaces in changed files.",
  "Auto save delay (ms)": "Wait this long after the last edit before saving.",
  "Minimum contrast ratio":
    "Auto uses the default ratio for the active terminal theme.",
  "Draw bold text in bright colors":
    "Use the bright ANSI palette when applications display bold text.",
  "Inline images": "Render images sent by terminal applications.",
  "Terminal bell": "Alert when a terminal rings its bell.",
  "Notification volume":
    "Applies to the selected sound. System Default uses the system volume.",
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
  disabled?: boolean;
  number?: { min: number; max: number; step?: number };
  placeholder?: string;
  anchor?: string;
  commitOnChange?: boolean;
  onSave?: (value: string) => Promise<unknown>;
};

export function SettingRow({
  name,
  detail = descriptions[name] && msg(descriptions[name]),
  value = "",
  children,
  options,
  segmented,
  path,
  multiline,
  disabled,
  number,
  placeholder,
  anchor,
  commitOnChange,
  onSave,
}: Props) {
  const controlId = useId();
  const descriptionId = controlId + "-detail";
  const [draft, setDraft] = useState(String(value));
  const [error, setError] = useState("");
  useEffect(() => setDraft(String(value)), [value]);
  async function save(next: string) {
    try {
      if (number) {
        const numeric = Number(next);
        if (
          !next.trim() ||
          !Number.isFinite(numeric) ||
          numeric < number.min ||
          numeric > number.max ||
          ((number.step ?? 1) === 1 && !Number.isInteger(numeric))
        ) {
          throw new Error(
            msg("Enter a value between {{v0}} and {{v1}}", { v0: number.min, v1: number.max }),
          );
        }
      }
      if ((await onSave?.(next)) === false)
        throw new Error(msg("Could not save setting"));
      setError("");
    } catch (e) {
      setError(String(e));
    }
  }
  const input = {
    className: multiline ? "w-72 max-w-full min-h-20" : "w-64 max-w-full",
    id: controlId,
    "aria-describedby": detail ? descriptionId : undefined,
    "aria-invalid": Boolean(error),
    value: draft,
    placeholder,
    disabled,
    onChange: (
      event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
    ) => {
      const next = event.target.value;
      setDraft(next);
      if (commitOnChange) void save(next);
    },
    onBlur: () => {
      if (!commitOnChange && draft !== String(value)) void save(draft);
    },
  };
  return (
    <div id={anchor ?? rowId(name)} className="settings-field">
      <div
        data-settings-row=""
        className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2"
      >
        <div className="min-w-0 grow basis-48 space-y-1">
          {onSave && !segmented && children == null ? (
            <label htmlFor={controlId} className="settings-label">
              {msg(name)}
            </label>
          ) : (
            <div className="settings-label">{msg(name)}</div>
          )}
          {detail && (
            <p
              id={descriptionId}
              className="settings-detail text-muted-foreground"
            >
              {detail}
            </p>
          )}
        </div>
        <div className="settings-row-control empty:hidden flex max-w-full flex-wrap items-center gap-2">
          {children ??
            (typeof value === "boolean" ? (
              <Switch
                id={controlId}
                aria-label={msg(name)}
                aria-describedby={detail ? descriptionId : undefined}
                checked={value}
                disabled={disabled}
                onCheckedChange={(next) => void save(String(next))}
              />
            ) : options ? (
              segmented ? (
                <SettingsSegmentedControl
                  ariaLabel={msg(name)}
                  ariaDescribedBy={detail ? descriptionId : undefined}
                  wrap
                  value={String(value)}
                  options={options.map(([value, label]) => ({
                    value,
                    label: msg(label),
                    disabled,
                  }))}
                  onChange={(next) => void save(next)}
                />
              ) : (
                <Select
                  value={"option:" + value}
                  onValueChange={(next) => void save(next.slice(7))}
                >
                  <SelectTrigger
                    id={controlId}
                    aria-label={msg(name)}
                    aria-describedby={detail ? descriptionId : undefined}
                    size="sm"
                    disabled={disabled}
                  >
                    <SelectValue placeholder={msg("Choose…")} />
                  </SelectTrigger>
                  <SelectContent>
                    {options.map(([id, label]) => (
                      <SelectItem key={id} value={"option:" + id}>
                        {msg(label)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )
            ) : onSave ? (
              <>
                {multiline ? (
                  <Textarea {...input} variant="code" />
                ) : (
                  <Input
                    {...input}
                    density="row"
                    type={number ? "number" : "text"}
                    {...number}
                    onKeyDown={(e) => {
                      if (e.key === "Escape" && draft !== String(value)) {
                        e.preventDefault();
                        setDraft(String(value));
                        setError("");
                      }
                      if (e.key === "Enter" && !e.nativeEvent.isComposing)
                        e.currentTarget.blur();
                    }}
                  />
                )}
                {path && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={disabled}
                    onClick={async () => {
                      try {
                        const folder = await api<string>("pick");
                        if (folder) await save(folder);
                      } catch (e) {
                        setError(String(e));
                      }
                    }}
                  >
                    {msg("Choose…")}
                  </Button>
                )}
              </>
            ) : null)}
        </div>
      </div>
      {error && (
        <div role="alert" className="set-error">
          {error}
        </div>
      )}
    </div>
  );
}
