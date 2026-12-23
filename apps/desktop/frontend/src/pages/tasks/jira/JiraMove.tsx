import { useState } from "react";
import { toast } from "sonner";
import { msg } from "../../../shared/i18n/use-translate";
import { Dialog, DialogContent, DialogFooter, DialogTitle } from "../../../shared/ui/dialog";
import { SelectField } from "../../../shared/ui/select";
import { Button } from "../../../shared/ui/button";
import { jiraApi } from "./api";
import { JiraField, empty } from "./JiraFields";
import type { JiraIssue, JiraTransition } from "./types";

type Move = { issue: JiraIssue; before?: string; after?: string; choices: JiraTransition[] };
export function useJiraMove(refresh: () => void, rank?: number) {
  const [pending, setPending] = useState<Move>(),
    [busy, wait] = useState(false),
    [values, setValues] = useState<Record<string, unknown>>({}),
    [choice, pick] = useState("");
  async function apply(move: Move, transition?: JiraTransition, fields?: Record<string, unknown>) {
    wait(true);
    try {
      if (transition) {
        const res = await jiraApi.updateIssue(
          move.issue.key,
          { transitionId: transition.id, transitionFields: fields },
          move.issue.siteId,
        );
        if (!res.ok) throw new Error(res.error || msg("Failed to update Jira issue."));
      }
      setPending(undefined);
      if (rank && (move.before || move.after)) await jiraApi.rank(move.issue, rank, move.before, move.after);
    } catch (e) {
      toast.error(String(e));
    } finally {
      refresh();
      wait(false);
    }
  }
  async function drop(issue: JiraIssue, statusIds: string[], before?: string, after?: string) {
    if (busy) return;
    wait(true);
    try {
      if (statusIds.includes(issue.status.id)) {
        if (!rank) toast.error(msg("Select a board with ranking enabled."));
        else await apply({ issue, choices: [], before, after });
        return;
      }
      const choices = (await jiraApi.listTransitions(issue.key, issue.siteId)).filter((t) =>
        statusIds.includes(t.to.id),
      );
      if (!choices.length) {
        toast.error(msg("No transition to this column is available."));
        return;
      }
      const move = { issue, before, after, choices };
      if (choices.length === 1 && !choices[0].fields?.some((f) => f.required)) await apply(move, choices[0]);
      else {
        setPending(move);
        pick(choices[0].id);
        setValues({});
      }
    } catch (e) {
      toast.error(String(e));
    } finally {
      wait(false);
    }
  }
  const selected = pending?.choices.find((t) => t.id === choice);
  return {
    drop,
    busy,
    dialog: pending && selected && (
      <Dialog
        open
        onOpenChange={(v) => {
          if (!v && !busy) setPending(undefined);
        }}
      >
        <DialogContent size="form" aria-describedby={undefined}>
          <DialogTitle>
            {pending.issue.key} · {selected.to.name}
          </DialogTitle>
          <SelectField
            aria-label={msg("Transition")}
            options={pending.choices.map((t) => ({ value: t.id, label: t.name }))}
            value={choice}
            onValueChange={(v) => {
              pick(v);
              setValues({});
            }}
          />
          {selected.fields?.map((f) => (
            <JiraField
              key={choice + f.key}
              name={f.key}
              issue={pending.issue}
              field={f}
              value={values[f.key]}
              change={(v) => setValues((prev) => ({ ...prev, [f.key]: v }))}
            />
          ))}
          <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={() => setPending(undefined)}>
            {msg("Cancel")}
          </Button>
          <Button
            disabled={
              busy ||
              Object.values(values).includes(undefined) ||
              selected.fields?.some((f) => f.required && empty(values[f.key]))
            }
            onClick={() => void apply(pending, selected, values)}
          >
            {msg("Move issue")}
          </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    ),
  };
}
