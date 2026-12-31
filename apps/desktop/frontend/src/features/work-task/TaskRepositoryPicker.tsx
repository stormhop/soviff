import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { FolderGit2, Globe, Loader2, Search } from "lucide-react";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { ProjectBadge } from "../../entities/project/ui/ProjectBadge";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { taskRepositories } from "../../shared/api/work-tasks";
import { msg } from "../../shared/i18n/use-translate";
import { useLanguage } from "../../shared/i18n/language";
import { Checkbox } from "../../shared/ui/checkbox";
import { RepositoryBranch } from "./RepositoryBranch";
import type { TaskNames } from "./task-names";
import type { TaskSetup } from "./use-task-setup";
import {
  choiceKey,
  replaceChoice,
  repositoryLink,
  reusableWorktrees,
  selectableProjects,
  toggleChoice,
  type Choice,
} from "./selection";
import "./work-task.css";

const none: ReadonlySet<string> = new Set();

export function TaskRepositoryPicker({ choices, onChange, spaceId, taken = none, names, onNames, setup, disabled }: {
  choices: Choice[];
  onChange: (choices: Choice[]) => void;
  spaceId: string;
  taken?: ReadonlySet<string>;
  names: TaskNames;
  onNames: (names: TaskNames) => void;
  setup: TaskSetup;
  disabled?: boolean;
}) {
  useLanguage();
  const byId = useProjectsStore((state) => state.byId);
  const ids = useProjectsStore((state) => state.ids);
  const workspaces = useWorkspacesStore((state) => state.byId);
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState(false);
  const only = filter && choices.length > 0;
  const link = repositoryLink(input);
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(input.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [input]);
  const matching = useMemo(
    () => selectableProjects(ids.map((id) => byId[id]).filter(Boolean), spaceId, link ? "" : input, taken),
    [ids, byId, spaceId, input, link, taken],
  );
  const tasks = useMemo(() => new Set(Object.values(byId).filter((project) => project.task).map((project) => project.id)), [byId]);
  const found = useQuery({
    queryKey: ["task-repositories", spaceId, link ? "" : query],
    queryFn: ({ signal }) => taskRepositories(spaceId, link ? "" : query, signal),
    staleTime: 60_000,
    retry: false,
    placeholderData: (previous, last) => (last?.queryKey[1] === spaceId ? previous : undefined),
  });
  const selected = new Map(choices.map((choice) => [choiceKey(choice), choice]));
  const toggle = (choice: Choice) => onChange(toggleChoice(choices, choice));
  const groups = only
    ? matching.map((group) => ({ ...group, projects: group.projects.filter((project) => selected.has("project:" + project.id)) })).filter((group) => group.projects.length)
    : matching;
  const needle = link ? "" : input.trim().toLowerCase();
  const nearby = (found.data?.nearby ?? []).filter((row) => row.name.toLowerCase().includes(needle) && (!only || selected.has("nearby:" + row.path)));
  const remote = (found.data?.remote ?? []).filter((row) => row.name.toLowerCase().includes(needle) && (!only || selected.has("remote:" + row.url)));
  const listed = new Set([...nearby.map((row) => "nearby:" + row.path), ...remote.map((row) => "remote:" + row.url), ...(link ? ["remote:" + link.url] : [])]);
  const earlier = choices.filter((choice) => choice.kind !== "project" && !listed.has(choiceKey(choice)));
  const providers = [...new Set(remote.map((row) => row.provider))];
  const single = groups.length === 1 && !groups[0].id;

  function row(choice: Extract<Choice, { name: string }>, detail: string) {
    const key = choiceKey(choice);
    return (
      <div className="task-picker-row" key={key}>
        <label>
          <Checkbox checked={selected.has(key)} disabled={disabled} onCheckedChange={() => toggle(choice)} />
          {choice.kind === "nearby" ? <FolderGit2 className="size-4 shrink-0 text-muted-foreground" /> : <Globe className="size-4 shrink-0 text-muted-foreground" />}
          <span className="truncate">{choice.name}</span>
        </label>
        {selected.has(key)
          ? <RepositoryBranch choice={choice} name={choice.name} names={names} onNames={onNames} setup={setup} disabled={disabled} />
          : <small title={choice.kind === "nearby" ? choice.path : choice.url}>{detail}</small>}
      </div>
    );
  }

  return (
    <div className="task-picker" role="group" aria-label={msg("Repositories")}>
      <div className="task-picker-search">
        <Search size={14} />
        <input
          value={input}
          disabled={disabled}
          autoComplete="off"
          spellCheck={false}
          aria-label={msg("Find a repository")}
          placeholder={msg("Find a repository or paste a link")}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing || event.metaKey || event.ctrlKey) return;
            event.preventDefault();
            const first = groups[0]?.projects[0];
            if (link) toggle(link);
            else if (input.trim() && first) toggle({ kind: "project", projectId: first.id });
            else return;
            setInput("");
          }}
        />
        {found.isFetching && <Loader2 size={13} className="animate-spin" aria-label={msg("Loading…")} />}
        <button type="button" className="task-picker-filter" aria-pressed={only} disabled={!choices.length} onClick={() => setFilter(!only)}>
          {msg("Chosen: {{count}}", { count: choices.length })}
        </button>
      </div>
      <div className="task-picker-list scrollbar-sleek">
        {link && row(link, msg("Clone and add"))}
        {earlier.map((choice) => choice.kind !== "project" && row(choice, choice.kind === "nearby" ? msg("Folder on disk") : msg("Will be cloned")))}
        {groups.map((group) => {
          const missing = group.projects.filter((project) => !selected.has("project:" + project.id));
          return (
            <div key={group.id || "other"} role="group" aria-label={group.name || msg("Without a group")}>
              {!single && (
                <div className="task-picker-group">
                  <span className="truncate">{group.name || msg("Without a group")}</span>
                  {!!group.id && group.projects.length > 1 && (
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => onChange(missing.length
                        ? [...choices, ...missing.map((project) => ({ kind: "project" as const, projectId: project.id }))]
                        : choices.filter((choice) => choice.kind !== "project" || !group.projects.some((project) => project.id === choice.projectId)))}
                    >
                      {missing.length ? msg("Select all") : msg("Clear selection")}
                    </button>
                  )}
                </div>
              )}
              {group.projects.map((project) => {
                const choice = selected.get("project:" + project.id);
                const active = choice?.kind === "project" ? choice : undefined;
                const worktrees = active ? reusableWorktrees(project.id, Object.values(workspaces), tasks) : [];
                return (
                  <div className="task-picker-row" key={project.id}>
                    <label>
                      <Checkbox
                        checked={!!active}
                        disabled={disabled || project.pathUnavailable}
                        onCheckedChange={() => toggle({ kind: "project", projectId: project.id })}
                      />
                      <ProjectBadge project={project} sidebar />
                      <span className="truncate">{project.displayName}</span>
                    </label>
                    {project.pathUnavailable ? <small>{msg("Folder unavailable")}</small> : active && (
                      <RepositoryBranch
                        choice={active}
                        name={project.displayName}
                        names={names}
                        onNames={onNames}
                        setup={setup}
                        worktrees={worktrees}
                        onWorktree={(workspaceId) => onChange(replaceChoice(choices, { kind: "project", projectId: project.id, ...(workspaceId && { workspaceId }) }))}
                        disabled={disabled}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          );
        })}
        {!!nearby.length && (
          <div role="group" aria-label={msg("Next to your projects")}>
            <div className="task-picker-group">{msg("Next to your projects")}</div>
            {nearby.map((item) => row({ kind: "nearby", path: item.path, name: item.name }, msg("Folder on disk")))}
          </div>
        )}
        {providers.map((provider) => (
          <div key={provider} role="group" aria-label={provider}>
            <div className="task-picker-group">{provider}</div>
            {remote.filter((item) => item.provider === provider).map((item) => row({ kind: "remote", url: item.url, name: item.name }, msg("Will be cloned")))}
          </div>
        ))}
        {found.data?.error && <p className="task-picker-empty">{found.data.error}</p>}
        {found.isError && <p className="task-picker-empty">{msg("Could not look for other repositories.")}</p>}
        {!link && !groups.length && !nearby.length && !remote.length && !earlier.length && !found.isFetching && (
          <p className="task-picker-empty">{needle ? msg("Nothing found. Paste a link to clone a repository.") : msg("No repositories yet. Paste a link to clone one.")}</p>
        )}
      </div>
    </div>
  );
}
