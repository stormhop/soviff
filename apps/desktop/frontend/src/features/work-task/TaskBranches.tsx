import { useEffect } from "react";
import { Loader2 } from "lucide-react";
import { msg } from "../../shared/i18n/use-translate";
import { Field, FieldLabel } from "../../shared/ui/field";
import { Input } from "../../shared/ui/input";
import { BranchSelect } from "./BranchSelect";
import type { Choice } from "./selection";
import { baseOf, restoreBases, sharedBranches, type TaskNames } from "./task-names";
import type { TaskSetup } from "./use-task-setup";
import "./work-task.css";

export function TaskBranches({ names, onChange, choices, setup, namePlaceholder, disabled }: {
  names: TaskNames;
  onChange: (names: TaskNames) => void;
  choices: Choice[];
  setup: TaskSetup;
  namePlaceholder?: string;
  disabled?: boolean;
}) {
  const { lists } = setup;
  useEffect(() => {
    const restored = restoreBases(names, choices, Object.fromEntries(Object.entries(lists).map(([id, list]) => [id, list?.branches])));
    if (restored !== names) onChange(restored);
  });
  const fresh = choices.filter((choice) => choice.kind !== "project" || !choice.workspaceId);
  const loaded = Object.values(lists).flatMap((list) => (list ? [list.branches] : []));
  const bases = new Set(fresh.map((choice) => baseOf(choice, names)));
  const common = bases.size > 1 ? undefined : [...bases][0] ?? names.base ?? "";
  const defaults = new Set(Object.values(lists).map((list) => list?.default));
  const fallback = common === "" && defaults.size > 1 ? msg("Default branch of each repository") : [...defaults][0] || msg("Default branch");
  const off = disabled || !fresh.length;
  return (
    <div className="task-branches" role="group" aria-label={msg("Branches of all repositories")}>
      <div className="grid min-w-0 gap-1.5">
        <FieldLabel>{msg("From branch")}</FieldLabel>
        <BranchSelect
          label={msg("Base branch for all repositories")}
          disabled={off}
          value={common}
          text={common === undefined ? msg("Different branches") : common || fallback}
          fallback={msg("Default branch of each repository")}
          custom={fresh.some((choice) => choice.kind !== "project")}
          options={sharedBranches(loaded).map(({ name, count }) => ({
            name,
            detail: count < loaded.length ? msg("in {{count}} of {{total}}", { count, total: loaded.length }) : undefined,
          }))}
          onChange={(base) => onChange({ ...names, base, bases: {} })}
        />
      </div>
      <Field label={msg("New branch")}>
        <Input
          variant="code"
          aria-label={msg("New branch for all repositories")}
          autoComplete="off"
          spellCheck={false}
          disabled={off}
          value={names.branch}
          placeholder={setup.branch}
          onChange={(event) => onChange({ ...names, branch: event.target.value, branches: {} })}
        />
      </Field>
      <p className="task-branches-note" role="status">
        {setup.refreshing ? <><Loader2 size={12} className="animate-spin" />{msg("Updating branches from the server…")}</>
          : setup.outdated.length ? msg("Could not update branches from the server: {{names}}. The list may be out of date.", { names: setup.outdated.join(", ") })
          : msg("For all chosen repositories. Change one in its row.")}
      </p>
      {namePlaceholder !== undefined && (
        <Field className="col-span-full" label={msg("Task name (optional)")}>
          <Input value={names.name} disabled={disabled} autoComplete="off" placeholder={namePlaceholder} onChange={(event) => onChange({ ...names, name: event.target.value })} />
        </Field>
      )}
    </div>
  );
}
