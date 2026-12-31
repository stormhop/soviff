import { ChevronDown } from "lucide-react";
import { msg } from "../../shared/i18n/use-translate";
import { Field, FieldLabel } from "../../shared/ui/field";
import { Input } from "../../shared/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "../../shared/ui/popover";
import { SelectField } from "../../shared/ui/select";
import type { Workspace } from "../../entities/workspace/model/generated-workspace";
import { BranchSelect } from "./BranchSelect";
import { choiceKey, type Choice } from "./selection";
import { baseOf, type TaskNames } from "./task-names";
import type { TaskSetup } from "./use-task-setup";

export function RepositoryBranch({ choice, name, names, onNames, setup, worktrees = [], onWorktree, disabled }: {
  choice: Choice;
  name: string;
  names: TaskNames;
  onNames: (names: TaskNames) => void;
  setup: TaskSetup;
  worktrees?: Workspace[];
  onWorktree?: (id: string) => void;
  disabled?: boolean;
}) {
  const key = choiceKey(choice);
  const project = choice.kind === "project" ? choice : undefined;
  const list = project && setup.lists[project.projectId];
  const member = project && setup.members[project.projectId];
  const attached = project?.workspaceId ? worktrees.find((item) => item.id === project.workspaceId) : undefined;
  const base = baseOf(choice, names);
  const error = project?.workspaceId ? undefined : member?.error;
  const shownBase = base || list?.default || msg("Default branch");
  const suggested = setup.suggest(member?.branch) ?? setup.branch ?? "…";
  const target = names.branches[key]?.trim() || suggested;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className="task-picker-branch" disabled={disabled} data-error={!!error || undefined} aria-label={msg("Branches of {{name}}", { name })}>
          <span>{error ? msg(error) : project?.workspaceId ? attached?.branch || msg("existing worktree") : shownBase + " → " + target}</span>
          <ChevronDown size={12} />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" collisionPadding={8} className="grid w-80 gap-3 p-3">
        <b className="truncate text-ui font-medium">{name}</b>
        {worktrees.length > 0 && onWorktree && (
          <div className="grid min-w-0 gap-1.5">
            <FieldLabel>{msg("Working folder")}</FieldLabel>
            <SelectField
              className="w-full"
              aria-label={msg("Working folder for {{name}}", { name })}
              value={project?.workspaceId ?? ""}
              options={[
                { value: "", label: msg("New worktree") },
                ...worktrees.map((item) => ({ value: item.id, label: item.branch || item.displayName })),
              ]}
              onValueChange={onWorktree}
            />
          </div>
        )}
        {!project?.workspaceId && (
          <>
            <div className="grid min-w-0 gap-1.5">
              <FieldLabel>{msg("From branch")}</FieldLabel>
              <BranchSelect
                label={msg("Base branch for {{name}}", { name })}
                value={base}
                text={shownBase}
                fallback={list?.default ? msg("Default: {{branch}}", { branch: list.default }) : msg("Default branch")}
                custom={!project}
                invalid={!!base && !!list && !list.branches.includes(base)}
                options={(list?.branches ?? []).map((branch) => ({ name: branch }))}
                onChange={(next) => onNames({ ...names, bases: { ...names.bases, [key]: next } })}
              />
            </div>
            <Field label={msg("New branch")}>
              <Input
                variant="code"
                aria-label={msg("New branch for {{name}}", { name })}
                autoComplete="off"
                spellCheck={false}
                value={names.branches[key] ?? ""}
                placeholder={suggested}
                onChange={(event) => onNames({ ...names, branches: { ...names.branches, [key]: event.target.value } })}
              />
            </Field>
            {error ? <p role="alert" className="text-xs text-destructive">{msg(error)}</p>
              : !project && <p className="text-xs text-muted-foreground">{msg("Branches are checked after the repository is connected")}</p>}
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}
