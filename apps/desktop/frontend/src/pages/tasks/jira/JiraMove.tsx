import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { msg } from "../../../shared/i18n/use-translate";
import { Dialog, DialogContent, DialogFooter, DialogTitle } from "../../../shared/ui/dialog";
import { Field } from "../../../shared/ui/field";
import { Input } from "../../../shared/ui/input";
import { SelectField } from "../../../shared/ui/select";
import { Button } from "../../../shared/ui/button";
import { jiraApi } from "./api";
import { needsTransitionForm } from "./helpers";
import { patchIssue, rankIssue, refreshIssue, refreshWorklogs, type JiraIssueTarget } from "./issue-data";
import { JiraField, empty } from "./JiraFields";
import { parseDuration } from "./time";
import { isoDate } from "../../../shared/lib/calendar";
import type { JiraIssue, JiraTransition } from "./types";

type Pending = { issue: JiraIssue; choices: JiraTransition[] };

const text = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function useJiraMove() {
  const client = useQueryClient();
  const active = useRef(new Set<string>());
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [pending, setPending] = useState<Pending>();
  const [choice, setChoice] = useState("");
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [time, setTime] = useState("");
  const id = (issue: JiraIssueTarget) => (issue.siteId ?? "") + ":" + issue.key;

  function ask(issue: JiraIssue, choices: JiraTransition[]) {
    setChoice(choices[0].id);
    setValues({});
    setTime("");
    setPending({ issue, choices });
  }

  function lock(issue: JiraIssue) {
    if (active.current.has(id(issue))) return false;
    active.current.add(id(issue));
    setBusy(new Set(active.current));
    return true;
  }
  function unlock(issue: JiraIssue) {
    active.current.delete(id(issue));
    setBusy(new Set(active.current));
  }

  async function run(issue: JiraIssue, transition: JiraTransition, fields?: Record<string, unknown>, undoable = true, seconds = 0) {
    if (!lock(issue)) return;
    await client.cancelQueries({ queryKey: ["jira-board-issues"] });
    patchIssue(client, issue, { status: transition.to, statusSince: new Date().toISOString() });
    let logged = false;
    try {
      const result = await jiraApi.updateIssue(issue.key, { transitionId: transition.id, transitionFields: fields }, issue.siteId);
      if (!result.ok) throw new Error(result.error || msg("Failed to update Jira issue."));
      toast.success(msg("{{key}} moved to {{status}}", { key: issue.key, status: transition.to.name }), undoable
        ? { action: { label: msg("Undo"), onClick: () => void undo({ ...issue, status: transition.to }, issue.status.id) } }
        : undefined);
      if (seconds) {
        const saved = await jiraApi.saveWorklog(issue.siteId ?? "", { key: issue.key, dates: [isoDate(new Date())], seconds, comment: "" });
        logged = saved.ok;
        if (!saved.ok) toast.error(msg("The status changed, but the time was not logged. {{error}}", { error: saved.error ?? "" }));
      }
    } catch (error) {
      patchIssue(client, issue, { status: issue.status, statusSince: issue.statusSince });
      toast.error(msg("{{key}} stays in {{status}}. {{error}}", { key: issue.key, status: issue.status.name, error: text(error) }));
    } finally {
      unlock(issue);
      void refreshIssue(client, issue);
      if (logged) void refreshWorklogs(client);
    }
  }

  async function loadTransitions(issue: JiraIssue) {
    if (!lock(issue)) return;
    try {
      return await jiraApi.listTransitions(issue.key, issue.siteId);
    } finally {
      unlock(issue);
    }
  }

  async function undo(issue: JiraIssue, statusId: string) {
    try {
      const list = await loadTransitions(issue);
      if (!list) return;
      const back = list.find((item) => item.to.id === statusId);
      if (!back) toast.error(msg("Jira does not allow moving this issue back."));
      else if (needsTransitionForm(back)) ask(issue, [back]);
      else await run(issue, back, undefined, false);
    } catch (error) {
      toast.error(text(error));
    }
  }

  async function apply(issue: JiraIssue, transition: JiraTransition) {
    if (needsTransitionForm(transition)) ask(issue, [transition]);
    else await run(issue, transition);
  }

  async function toStatuses(issue: JiraIssue, statusIds: readonly string[]) {
    try {
      const list = await loadTransitions(issue);
      if (!list) return;
      const choices = list.filter((item) => statusIds.includes(item.to.id));
      if (!choices.length) toast.error(msg("No transition to this column is available."));
      else if (choices.length > 1) ask(issue, choices);
      else await apply(issue, choices[0]);
    } catch (error) {
      toast.error(text(error));
    }
  }

  async function rank(issue: JiraIssue, field: number, before?: string, after?: string) {
    if (!lock(issue)) return;
    await client.cancelQueries({ queryKey: ["jira-board-issues"] });
    rankIssue(client, issue, before, after);
    try {
      await jiraApi.rank(issue, field, before, after);
    } catch (error) {
      toast.error(text(error));
    } finally {
      unlock(issue);
      void client.invalidateQueries({ queryKey: ["jira-board-issues"] });
    }
  }

  const selected = pending?.choices.find((item) => item.id === choice);
  const fields = selected?.fields?.filter((field) => field.required || field.key === "resolution") ?? [];
  const seconds = parseDuration(time);
  const timeInvalid = !!time.trim() && (!seconds || seconds > 86400);
  const dialog = pending && selected && (
    <Dialog open onOpenChange={(open) => !open && setPending(undefined)}>
      <DialogContent size="form" aria-describedby={undefined}>
        <DialogTitle>{pending.issue.key} · {selected.to.name}</DialogTitle>
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            setPending(undefined);
            void run(pending.issue, selected, Object.keys(values).length ? values : undefined, true, seconds ?? 0);
          }}
        >
          {pending.choices.length > 1 && (
            <SelectField
              aria-label={msg("Transition")}
              options={pending.choices.map((item) => ({ value: item.id, label: item.name }))}
              value={choice}
              onValueChange={(next) => {
                setChoice(next);
                setValues({});
              }}
            />
          )}
          {fields.map((field) => (
            <JiraField
              key={choice + field.key}
              name={field.key}
              issue={pending.issue}
              field={field}
              value={values[field.key]}
              change={(value) => setValues((current) => ({ ...current, [field.key]: value }))}
            />
          ))}
          <Field label={msg("Time spent today (optional)")}>
            <Input value={time} aria-invalid={timeInvalid} placeholder={msg("1h 30m")} onChange={(event) => setTime(event.target.value)} />
          </Field>
          {timeInvalid && <p role="alert" className="text-xs text-destructive">{msg("Enter time such as 1h 30m")}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setPending(undefined)}>{msg("Cancel")}</Button>
            <Button type="submit" disabled={timeInvalid || Object.values(values).includes(undefined) || fields.some((field) => field.required && empty(values[field.key]))}>
              {msg("Move issue")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
  return { apply, toStatuses, rank, dialog, pending: (issue: JiraIssueTarget) => busy.has(id(issue)) };
}

export type JiraMove = ReturnType<typeof useJiraMove>;
