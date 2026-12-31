import { useProjectsStore } from "../../entities/project/model/projects-store";
import { activeSpaceId, useActiveSpace } from "../../entities/space/model/spaces";
import { msg } from "../../shared/i18n/use-translate";
import { setHomeChoices, useHomeTask } from "./home-mode";
import { choiceNames } from "./selection";
import { TaskBranches } from "./TaskBranches";
import { TaskRepositoryPicker } from "./TaskRepositoryPicker";
import { canNameTask, type TaskNames } from "./task-names";
import { useTaskSetup } from "./use-task-setup";
import "./work-task.css";

export function taskSummary(names: string[], error?: string) {
  if (error) return error;
  if (names.length < 2) return names.length ? msg("Choose one more repository: a task needs at least two") : msg("Choose at least two repositories");
  return msg("{{count}} repositories", { count: names.length, defaultValue_one: "{{count}} repository" }) + ": " + names.join(", ");
}

function homeSummary(chosen: string[], error: string, names: TaskNames, prompt: string) {
  if (error || chosen.length < 2 || prompt.trim()) return taskSummary(chosen, error);
  return canNameTask(names, prompt)
    ? msg("Soviff prepares the worktrees. You can write to the agent later.")
    : msg("Enter a new branch, a task name or a message");
}

export function HomeTaskForm({ prompt, names, onNames, busy }: {
  prompt: string;
  names: TaskNames;
  onNames: (names: TaskNames) => void;
  busy: boolean;
}) {
  const projects = useProjectsStore((state) => state.byId);
  const choices = useHomeTask((state) => state.choices);
  const progress = useHomeTask((state) => state.progress);
  const spaceId = useActiveSpace()?.id ?? activeSpaceId();
  const setup = useTaskSetup({ names, choices, prompt, spaceId });
  const chosen = choiceNames(choices, (id) => projects[id]?.displayName);
  return (
    <div className="task-form" role="group" aria-label={msg("Task repositories")}>
      <p className="task-summary" role="status" data-error={!!setup.error || undefined}>
        {progress ? msg("Connecting {{name}}…", { name: progress }) : busy ? msg("Creating the task…") : homeSummary(chosen, setup.error, names, prompt)}
      </p>
      <TaskRepositoryPicker choices={choices} onChange={setHomeChoices} spaceId={spaceId} names={names} onNames={onNames} setup={setup} disabled={busy} />
      <TaskBranches names={names} onChange={onNames} choices={choices} setup={setup} disabled={busy}
        namePlaceholder={prompt.trim().split("\n")[0].slice(0, 60) || msg("Taken from the message or the branch")} />
    </div>
  );
}
