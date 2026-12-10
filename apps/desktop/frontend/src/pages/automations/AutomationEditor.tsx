import { msg } from "../../shared/i18n/use-translate";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { SelectField } from "@/components/ui/select";
import { useState } from "react";
import { Dialog, DialogContent, DialogTitle } from "../../shared/ui/dialog";
import { Button } from "../../shared/ui/button";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import {
  availableModes,
  approvalModeInfo,
  normalizeMode,
} from "../../entities/harness/model/types";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import type { Provider } from "../../entities/provider/model/types";
import {
  changeAutomation,
  type Automation,
  type Definition,
} from "../../shared/api/automations";
import { templates } from "./templates";
export const weekdays = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];
const presets = ["hourly", "daily", "weekdays", "weekly"];
export function AutomationEditor({
  initial,
  providers,
  withTemplate,
  close,
  saved,
}: {
  initial?: Automation;
  providers: Provider[];
  withTemplate: boolean;
  close: () => void;
  saved: (id: string) => void;
}) {
  const projects = useProjectsStore((s) => s.byId),
    workspaces = useWorkspacesStore((s) => s.byId),
    settings = useSettingsStore((s) => s.settings);
  const [form, setForm] = useState<Definition>(
    () =>
      initial ?? {
        name: "",
        projectId: Object.keys(projects)[0] ?? "",
        agent:
          providers.find((p) => p.id === settings.provider)?.id ??
          providers[0]?.id ??
          "",
        model: "",
        permissionMode: settings.agentPermissionDefault,
        prompt: "",
        trigger: "daily",
        time: "09:00",
        weekday: 1,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        workspaceMode: "new-worktree",
        workspaceId: "",
        sessionMode: "fresh",
        precheck: "",
        precheckTimeoutSec: 60,
        timeoutSec: 3600,
        missedRunGraceSec: 3600,
        enabled: true,
        ...(withTemplate ? templates[0] : {}),
      },
  );
  const [schedule, setSchedule] = useState(
    presets.includes(form.trigger)
      ? form.trigger
      : form.trigger.includes("=")
        ? "rrule"
        : "cron",
  );
  const [cron, setCron] = useState(
    schedule === "cron" ? form.trigger.split(/\s+/) : ["0", "9", "*", "*", "*"],
  );
  const [rule, setRule] = useState(
    schedule === "rrule" ? form.trigger : "FREQ=DAILY;BYHOUR=9;BYMINUTE=0",
  );
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const agent = providers.find((p) => p.id === form.agent);
  const patch = (values: Partial<Definition>) =>
    setForm((f) => ({ ...f, ...values }));
  const field = (key: keyof Definition) => ({
    value: String(form[key]),
    onChange: (
      e: React.ChangeEvent<
        HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
      >,
    ) =>
      patch({
        [key]:
          typeof form[key] === "number"
            ? Number(e.target.value)
            : e.target.value,
      }),
  });
  const targets = Object.values(workspaces).filter(
    (w) =>
      w.projectId === form.projectId &&
      !w.isArchived &&
      !w.isSleeping &&
      !w.prunable,
  );
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const a = await changeAutomation<Automation>(
        initial ? "update" : "create",
        initial?.id ?? "",
        {
          ...form,
          trigger:
            schedule === "cron"
              ? cron.join(" ")
              : schedule === "rrule"
                ? rule
                : schedule,
          permissionMode: normalizeMode(form.permissionMode, agent),
          workspaceId:
            form.workspaceMode === "existing" ? form.workspaceId : "",
        },
      );
      saved(a.id);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent className="automation-dialog" aria-describedby={undefined}>
        <DialogTitle>
          {initial ? msg("Edit automation") : msg("Create automation")}
        </DialogTitle>
        <form onSubmit={submit}>
          <div className="automation-fields">
            <label>{msg("Automation name")}<input required autoFocus {...field("name")} />
            </label>
            <div className="automation-pair">
              <label>{msg("Project")}<SelectField
                  required
                  value={form.projectId}
                  onValueChange={(value) => patch({ projectId: value, workspaceId: "" })}
                  aria-label={msg("Project")}
                  className="w-full min-w-0"
                  options={Object.values(projects).map((p) => ({ value: p.id, label: p.displayName }))}
                />
              </label>
              <label>{msg("Agent")}<SelectField
                  required
                  value={form.agent}
                  onValueChange={(value) => patch({ agent: value, model: "" })}
                  aria-label={msg("Agent")}
                  placeholder={msg("No available agents")}
                  className="w-full min-w-0"
                  options={providers.map((p) => ({ value: p.id, label: p.name }))}
                />
              </label>
            </div>
            <div className="automation-pair">
              <label>{msg("Model")}<input
                  {...field("model")}
                  placeholder={agent?.model || msg("Agent default")}
                />
              </label>
              <label>{msg("Permissions")}<SelectField
                  value={normalizeMode(form.permissionMode, agent)}
                  onValueChange={(value) => patch({ permissionMode: value })}
                  aria-label={msg("Permissions")}
                  className="w-full min-w-0"
                  options={availableModes(agent).map((v) => ({
                    value: v,
                    label: approvalModeInfo(v, agent).name,
                  }))}
                />
              </label>
            </div>
            <label>{msg("Prompt")}<textarea required rows={3} {...field("prompt")} />
            </label>
            <label>{msg("Use template")}<SelectField
                value=""
                onValueChange={(value) => {
                  const t = templates.find((t) => t.name === value);
                  if (t) {
                    patch(t);
                    setSchedule(t.trigger);
                  }
                }}
                aria-label={msg("Use template")}
                className="w-full min-w-0"
                options={[
                  { value: "", label: msg("Select a template…") },
                  ...templates.map((t) => ({ value: t.name, label: msg(t.name) })),
                ]}
              />
            </label>
            <label>{msg("Schedule")}<SelectField
                value={schedule}
                onValueChange={setSchedule}
                aria-label={msg("Schedule")}
                className="w-full min-w-0"
                options={[
                  ...presets.map((v) => ({ value: v, label: msg(v[0].toUpperCase() + v.slice(1)) })),
                  { value: "cron", label: msg("Custom cron") },
                  { value: "rrule", label: msg("RRULE") },
                ]}
              />
            </label>
            {schedule === "cron" ? (
              <div className="automation-cron">
                {["Minute", "Hour", "Day", "Month", "Weekday"].map((n, i) => (
                  <label key={n}>
                    {msg(n)}
                    <input
                      required
                      value={cron[i]}
                      onChange={(e) =>
                        setCron(
                          cron.map((v, j) => (j === i ? e.target.value : v)),
                        )
                      }
                    />
                  </label>
                ))}
              </div>
            ) : schedule === "rrule" ? (
              <label>{msg("Recurrence rule")}<input
                  required
                  value={rule}
                  onChange={(e) => setRule(e.target.value)}
                />
              </label>
            ) : (
              <div className="automation-pair">
                <label>{msg("Time")}<input type="time" required {...field("time")} />
                </label>
                {schedule === "weekly" && (
                  <label>{msg("Weekday")}<SelectField
                      value={form.weekday}
                      onValueChange={(value) => patch({ weekday: Number(value) })}
                      aria-label={msg("Weekday")}
                      className="w-full min-w-0"
                      options={weekdays.map((d, i) => ({ value: i, label: msg(d) }))}
                    />
                  </label>
                )}
              </div>
            )}
            <div className="flex flex-wrap items-end gap-3">
              <label className="min-w-44 flex-1">{msg("Workspace")}<SelectField
                  value={form.workspaceMode}
                  onValueChange={(value) =>
                    patch({
                      workspaceMode: value,
                      sessionMode: "fresh",
                      workspaceId: targets[0]?.id ?? "",
                    })
                  }
                  aria-label={msg("Workspace")}
                  className="w-full min-w-0"
                  options={[
                    { value: "new-worktree", label: msg("New worktree each run") },
                    { value: "existing", label: msg("Existing workspace") },
                  ]}
                />
              </label>
              <div className="grid shrink-0 gap-1 text-xs font-medium">
                <span>{msg("Session")}</span>
                <ToggleGroup type="single" variant="segmented-card" size="sm" spacing={1}
                  aria-label={msg("Session")} value={form.sessionMode} disabled={form.workspaceMode !== "existing"}
                  onValueChange={(value) => { if (value) patch({ sessionMode: value }); }}>
                  <ToggleGroupItem value="fresh">{msg("Fresh")}</ToggleGroupItem>
                  <ToggleGroupItem value="reuse">{msg("Reuse")}</ToggleGroupItem>
                </ToggleGroup>
              </div>
            </div>
            {form.workspaceMode === "existing" && (
              <label>{msg("Existing workspace")}<SelectField
                  required
                  value={form.workspaceId}
                  onValueChange={(value) => patch({ workspaceId: value })}
                  aria-label={msg("Existing workspace")}
                  placeholder={msg("Select workspace")}
                  className="w-full min-w-0"
                  options={targets.map((w) => ({ value: w.id, label: w.displayName }))}
                />
              </label>
            )}
            <details>
              <summary>{msg("Advanced schedule and precheck")}</summary>
              <div className="automation-pair">
                <label>{msg("Timezone")}<input {...field("timezone")} placeholder={msg("System timezone")} />
                </label>
                <label>{msg("Missed-run grace (seconds)")}<input
                    type="number"
                    min="0"
                    required
                    {...field("missedRunGraceSec")}
                  />
                </label>
              </div>
              <label>{msg("Precheck")}<input
                  {...field("precheck")}
                  placeholder={msg("Shell command for scheduled runs")}
                />
              </label>
              <div className="automation-pair">
                <label>{msg("Precheck timeout (seconds)")}<input
                    type="number"
                    min="1"
                    required
                    {...field("precheckTimeoutSec")}
                  />
                </label>
                <label>{msg("Run timeout (seconds)")}<input
                    type="number"
                    min="1"
                    required
                    {...field("timeoutSec")}
                  />
                </label>
              </div>
            </details>
          </div>
          {error && <p role="alert">{error}</p>}
          <footer>
            <small>{msg("Once saved, runs automatically until paused.")}</small>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={close}
            >
              {msg("Cancel")}
            </Button>
            <Button size="sm" disabled={busy || !agent}>
              {busy ? msg("Saving…") : initial ? msg("Save changes") : msg("Create")}
            </Button>
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  );
}
