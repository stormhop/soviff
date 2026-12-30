import { msg } from "../../../shared/i18n/use-translate";
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { SettingsSegmentedControl } from "./SettingsSegmentedControl";
import { Button } from "../../../shared/ui/button";
import { Textarea } from "../../../shared/ui/input";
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
import { Minus, Plus, RotateCcw } from "lucide-react";
import { Hint } from "../../../shared/ui/Hint";
import { defaultValue } from "./setting-defaults";
import { rowId } from "./settings-navigation";
import { formatKeys } from "../../../app/platform";

export const descriptions: Record<string, string> = {
  "Undo agent turns": "Save a snapshot of Git files before and after each turn, so you can undo it from the chat. Works with Codex and Claude Code.",
  "Status bar providers": "Choose up to three. The first stays visible in narrow windows. Clear the selection to switch back to automatic.",
  "Usage detail": "Show usage periods and reset times when space allows.",
  "Agent activity": "Shown when agents are working or waiting for approval.",
  "Ports": "Shows the port count for the current workspace.",
  "Keep awake": "Show the sleep control. Hiding it does not change the sleep setting.",
  "Git blame": "Shows the last commit for the current line in the editor.",
  "CLI updates": "Shown when update checks are enabled and updates are available.",
  "Search command or keys":
    "Keyboard bindings, modified, conflicts, unassigned",
  "MCP configuration":
    "Model Context Protocol servers, arguments and environment",
  "Agent permissions":
    "Default mode for new chats. Existing chats keep their mode.",
  "Next message suggestions": "After each turn, suggest your next message in the empty message field. Press Tab to accept it. Each suggestion is an extra Codex or Claude request.",
  "Speech language": "The language you speak. English terms inside Russian or Ukrainian speech are recognized too.",
  "Words to recognize": "Names and terms, one per line. To write a word differently, add the result after an equals sign: ребейз = rebase.",
  "Generated chat titles": "Name chats from the first prompt.",
  "Trust the folder when Soviff starts an agent":
    "Automatically trust project settings and hooks. Turn off to let agents ask for unconfirmed folders.",
  "Inactive for days": "Count from the last workspace activity.",
  "Workspace directory": "Parent folder for new worktrees.",
  "Preview tabs": "Reuse a preview tab when opening files with a single click.",
  "Cycle tabs in": "Choose which order {{keys}} uses to switch tabs.",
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
  "Agent task complete": "Also alert when an agent or workspace setup fails.",
  "Terminal bell": "Alert when a terminal rings its bell.",
  "Notification volume":
    "Applies to the selected sound. System Default uses the system volume.",
  "Refresh local base":
    "Fetch the latest base branch before creating a worktree.",
  "Push after commit": "Default for the commit button.",
  "Retry transient errors":
    "Retry temporary provider failures up to two times.",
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
  number?: { min: number; max: number; step?: number; unit?: string };
  placeholder?: string;
  anchor?: string;
  resetValue?: string;
  commitOnChange?: boolean;
  onSave?: (value: string) => Promise<unknown>;
};

export function SettingRow({
  name,
  detail = descriptions[name] && msg(descriptions[name], { keys: formatKeys(["ctrl", "tab"]) }),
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
  resetValue,
  commitOnChange,
  onSave,
}: Props) {
  const initial = resetValue ?? defaultValue(name);
  const controlId = useId();
  const descriptionId = controlId + "-detail";
  const [draft, setDraft] = useState(String(value));
  const [error, setError] = useState("");
  const editStart = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (editStart.current === null) setDraft(String(value));
  }, [value]);
  const numericDraft = draft.trim() ? Number(draft.replace(",", ".")) : NaN;
  function adjust(direction: number) {
    if (!number || disabled) return;
    const { min, max, step = 1 } = number;
    const base = Number.isFinite(numericDraft) ? numericDraft : Number(value);
    const ticks = Math.round((base - min) / step) + direction;
    const next = String(
      Math.max(min, Math.min(max, Number((min + ticks * step).toFixed(8)))),
    );
    editStart.current = null;
    setDraft(next);
    void save(next);
  }
  async function save(next: string) {
    try {
      if (number) {
        const numeric = Number(next.replace(",", "."));
        const steps = (numeric - number.min) / (number.step ?? 1);
        if (
          !/^(?:\d+[.,]?|\d*[.,]\d+)$/.test(next.trim()) ||
          !Number.isFinite(numeric) ||
          numeric < number.min ||
          numeric > number.max
        ) {
          throw new Error(
            msg("Enter a value between {{v0}} and {{v1}}", {
              v0: number.min,
              v1: number.max,
            }),
          );
        }
        if (Math.abs(steps - Math.round(steps)) > 1e-8)
          throw new Error(
            msg("Use increments of {{step}}", { step: number.step ?? 1 }),
          );
        next = String(numeric);
        setDraft(next);
      }
      if ((await onSave?.(next)) === false)
        throw new Error(msg("Could not save setting"));
      setError("");
    } catch (e) {
      setError(e instanceof Error ? msg(e.message) : String(e));
    }
  }
  const input = {
    className: multiline ? "w-72 max-w-full min-h-20" : "w-64 max-w-full",
    id: controlId,
    "aria-describedby": detail ? descriptionId : undefined,
    "aria-invalid": Boolean(error),
    "data-settings-draft": draft !== String(value),
    value: draft,
    placeholder,
    disabled,
    onChange: (
      event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
    ) => {
      const next = event.target.value;
      if (!commitOnChange) editStart.current ??= draft;
      setDraft(next);
      setError("");
      if (commitOnChange) void save(next);
    },
    onKeyDown: (
      event: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>,
    ) => {
      if (event.nativeEvent.isComposing) return;
      if (number && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
        event.preventDefault();
        adjust(event.key === "ArrowUp" ? 1 : -1);
      }
      if (event.key === "Escape" && draft !== String(value)) {
        event.preventDefault();
        editStart.current = null;
        setDraft(String(value));
        setError("");
      }
      if (!multiline && event.key === "Enter") event.currentTarget.blur();
    },
    onBlur: () => {
      const start = editStart.current;
      editStart.current = null;
      if (start !== null && (draft !== start || draft !== String(value)))
        void save(draft);
    },
  };
  return (
    <div id={anchor ?? rowId(name)} className="settings-field">
      <div
        data-settings-row=""
        className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2"
      >
        <div className="min-w-48 max-w-full flex-[1_1_12rem] space-y-0.5">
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
          {initial !== undefined &&
            onSave &&
            String(initial) !== String(value) && (
              <Hint label={msg("Reset {{name}}", { name: msg(name) })}>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  className="settings-reset"
                  aria-label={msg("Reset {{name}}", { name: msg(name) })}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void save(String(initial))}
                >
                  <RotateCcw className="size-3.5" />
                </Button>
              </Hint>
            )}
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
                ) : number ? (
                  <div className="settings-stepper" data-unit={number.unit || undefined} data-disabled={!!disabled}>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label={msg("Decrease {{name}}", { name: msg(name) })}
                      disabled={disabled || numericDraft <= number.min}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => adjust(-1)}
                    >
                      <Minus />
                    </Button>
                    <Input
                      {...input}
                      className="min-w-0 text-center tabular-nums"
                      density="row"
                      surface="embedded"
                      inputMode={number.step ? "decimal" : "numeric"}
                      role="spinbutton"
                      aria-valuemin={number.min}
                      aria-valuemax={number.max}
                      aria-valuenow={
                        Number.isFinite(numericDraft) ? numericDraft : undefined
                      }
                      aria-valuetext={
                        number.unit ? draft + " " + number.unit : undefined
                      }
                    />
                    {number.unit && <span aria-hidden>{number.unit}</span>}
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label={msg("Increase {{name}}", { name: msg(name) })}
                      disabled={disabled || numericDraft >= number.max}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => adjust(1)}
                    >
                      <Plus />
                    </Button>
                  </div>
                ) : (
                  <Input {...input} density="row" />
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
                        setError(e instanceof Error ? msg(e.message) : String(e));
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
