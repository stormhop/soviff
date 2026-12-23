import { useState } from "react";
import { msg } from "../../shared/i18n/use-translate";
import { Checkbox } from "../../shared/ui/checkbox";
import { SelectField } from "../../shared/ui/select";
import { agentNames, type SkillSource } from "./skills";

export function useSkillTargets(sources: SkillSource[]) {
  const [project, setProject] = useState("");
  const [folders, setFolders] = useState<string[]>(["agents", "claude"]);
  const options = sources.filter((source) => source.writable && (source.projectId ?? "") === project);
  const ids = options.filter((source) => folders.includes(source.folder)).map((source) => source.id);
  return { project, setProject, folders, setFolders, options, ids };
}

export function SkillTargets({ sources, targets, disabled }: {
  sources: SkillSource[];
  targets: ReturnType<typeof useSkillTargets>;
  disabled?: boolean;
}) {
  const projects = new Map(sources.flatMap((source) =>
    source.projectId && source.writable ? [[source.projectId, source.project ?? ""] as const] : []));
  return (
    <div className="grid gap-3">
      <div className="grid gap-1.5">
        <span className="text-xs font-medium">{msg("Available in")}</span>
        <SelectField
          aria-label={msg("Available in")}
          className="w-full"
          disabled={disabled}
          value={targets.project}
          onValueChange={targets.setProject}
          options={[
            { value: "", label: msg("All projects") },
            ...[...projects].map(([value, label]) => ({ value, label })),
          ]}
        />
      </div>
      <fieldset className="grid gap-1.5" disabled={disabled}>
        <legend className="mb-1.5 text-xs font-medium">{msg("Skill folders")}</legend>
        {targets.options.map((source) => (
          <label key={source.id} className="flex min-w-0 items-start gap-2">
            <Checkbox
              className="mt-0.5"
              checked={targets.folders.includes(source.folder)}
              onCheckedChange={(checked) => targets.setFolders((current) => checked === true
                ? [...current, source.folder]
                : current.filter((folder) => folder !== source.folder))}
            />
            <span className="min-w-0">
              <span className="block">
                {msg(source.label)}
                {source.folder === "agents" && (
                  <span className="text-muted-foreground"> · {agentNames(source.agents)}</span>
                )}
              </span>
              <span className="block truncate font-mono text-2xs text-muted-foreground">{source.path}</span>
            </span>
          </label>
        ))}
      </fieldset>
    </div>
  );
}
