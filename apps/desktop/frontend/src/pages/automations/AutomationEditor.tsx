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
          {initial ? "Edit automation" : "Create automation"}
        </DialogTitle>
        <form onSubmit={submit}>
          <div className="automation-fields">
            <label>
              Automation name
              <input required autoFocus {...field("name")} />
            </label>
            <div className="automation-pair">
              <label>
                Project
                <SelectField
                  required
                  value={form.projectId}
                  onValueChange={(value) => patch({ projectId: value, workspaceId: "" })}
                  aria-label="Project"
                  className="w-full min-w-0"
                  options={Object.values(projects).map((p) => ({ value: p.id, label: p.displayName }))}
                />
              </label>
              <label>
                Agent
                <SelectField
                  required
                  value={form.agent}
                  onValueChange={(value) => patch({ agent: value, model: "" })}
                  aria-label="Agent"
                  placeholder="No available agents"
                  className="w-full min-w-0"
                  options={providers.map((p) => ({ value: p.id, label: p.name }))}
                />
              </label>
            </div>
            <div className="automation-pair">
              <label>
                Model
                <input
                  {...field("model")}
                  placeholder={agent?.model || "Agent default"}
                />
              </label>
              <label>
                Permissions
                <SelectField
                  value={normalizeMode(form.permissionMode, agent)}
                  onValueChange={(value) => patch({ permissionMode: value })}
                  aria-label="Permissions"
                  className="w-full min-w-0"
                  options={availableModes(agent).map((v) => ({
                    value: v,
                    label: approvalModeInfo(v).name,
                  }))}
                />
              </label>
            </div>
            <label>
              Prompt
              <textarea required rows={3} {...field("prompt")} />
            </label>
            <label>
              Use template
              <SelectField
                value=""
                onValueChange={(value) => {
                  const t = templates.find((t) => t.name === value);
                  if (t) {
                    patch(t);
                    setSchedule(t.trigger);
                  }
                }}
                aria-label="Use template"
                className="w-full min-w-0"
                options={[
                  { value: "", label: "Select a template…" },
                  ...templates.map((t) => ({ value: t.name, label: t.name })),
                ]}
              />
            </label>
            <label>
              Schedule
              <SelectField
                value={schedule}
                onValueChange={setSchedule}
                aria-label="Schedule"
                className="w-full min-w-0"
                options={[
                  ...presets.map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) })),
                  { value: "cron", label: "Custom cron" },
                  { value: "rrule", label: "RRULE" },
                ]}
              />
            </label>
            {schedule === "cron" ? (
              <div className="automation-cron">
                {["Minute", "Hour", "Day", "Month", "Weekday"].map((n, i) => (
                  <label key={n}>
                    {n}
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
              <label>
                Recurrence rule
                <input
                  required
                  value={rule}
                  onChange={(e) => setRule(e.target.value)}
                />
              </label>
            ) : (
              <div className="automation-pair">
                <label>
                  Time
                  <input type="time" required {...field("time")} />
                </label>
                {schedule === "weekly" && (
                  <label>
                    Weekday
                    <SelectField
                      value={form.weekday}
                      onValueChange={(value) => patch({ weekday: Number(value) })}
                      aria-label="Weekday"
                      className="w-full min-w-0"
                      options={weekdays.map((d, i) => ({ value: i, label: d }))}
                    />
                  </label>
                )}
              </div>
            )}
            <div className="automation-pair">
              <label>
                Workspace
                <SelectField
                  value={form.workspaceMode}
                  onValueChange={(value) =>
                    patch({
                      workspaceMode: value,
                      sessionMode: "fresh",
                      workspaceId: targets[0]?.id ?? "",
                    })
                  }
                  aria-label="Workspace"
                  className="w-full min-w-0"
                  options={[
                    { value: "new-worktree", label: "New worktree each run" },
                    { value: "existing", label: "Existing workspace" },
                  ]}
                />
              </label>
              <div>
                <span>Session</span>
                <ToggleGroup type="single" variant="segmented-card" size="sm" spacing={1}
                  aria-label="Session" value={form.sessionMode} disabled={form.workspaceMode !== "existing"}
                  onValueChange={(value) => { if (value) patch({ sessionMode: value }); }}>
                  <ToggleGroupItem value="fresh">Fresh</ToggleGroupItem>
                  <ToggleGroupItem value="reuse">Reuse</ToggleGroupItem>
                </ToggleGroup>
              </div>
            </div>
            {form.workspaceMode === "existing" && (
              <label>
                Existing workspace
                <SelectField
                  required
                  value={form.workspaceId}
                  onValueChange={(value) => patch({ workspaceId: value })}
                  aria-label="Existing workspace"
                  placeholder="Select workspace"
                  className="w-full min-w-0"
                  options={targets.map((w) => ({ value: w.id, label: w.displayName }))}
                />
              </label>
            )}
            <details>
              <summary>Advanced schedule and precheck</summary>
              <div className="automation-pair">
                <label>
                  Timezone
                  <input {...field("timezone")} placeholder="System timezone" />
                </label>
                <label>
                  Missed-run grace (seconds)
                  <input
                    type="number"
                    min="0"
                    required
                    {...field("missedRunGraceSec")}
                  />
                </label>
              </div>
              <label>
                Precheck
                <input
                  {...field("precheck")}
                  placeholder="Shell command for scheduled runs"
                />
              </label>
              <div className="automation-pair">
                <label>
                  Precheck timeout (seconds)
                  <input
                    type="number"
                    min="1"
                    required
                    {...field("precheckTimeoutSec")}
                  />
                </label>
                <label>
                  Run timeout (seconds)
                  <input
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
            <small>Once saved, runs automatically until paused.</small>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={close}
            >
              Cancel
            </Button>
            <Button size="sm" disabled={busy || !agent}>
              {busy ? "Saving…" : initial ? "Save changes" : "Create"}
            </Button>
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  );
}
