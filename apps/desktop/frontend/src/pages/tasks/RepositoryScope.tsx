import { useState } from "react";
import { Library } from "lucide-react";
import type { Space } from "../../entities/session/model/generated";
import { ProjectBadge } from "../../entities/project/ui/ProjectBadge";
import { SpaceIcon } from "../../entities/space/ui/SpaceIcon";
import type { Project } from "../../entities/workspace/model/generated-workspace";
import { msg } from "../../shared/i18n/english";
import { ScopePicker } from "./ScopePicker";

export const wholeAccount = "account";
const inSpace = "space";

export function RepositoryScope({ space, projects, value, onSelect }: {
  space: Space;
  projects: readonly Project[];
  value: string;
  onSelect: (value: string) => void;
}) {
  const [query, setQuery] = useState("");
  const areas = [
    { value: inSpace, label: msg("Projects of the space"), icon: <SpaceIcon space={space} className="size-4 shrink-0" /> },
    { value: wholeAccount, label: msg("All repositories"), icon: <Library className="size-4 shrink-0 text-muted-foreground" /> },
  ];
  const repositories = projects.map((project) => ({
    value: project.id,
    label: project.displayName,
    icon: <ProjectBadge project={project} sidebar className="size-4" />,
  }));
  const selected = value || inSpace;
  const current = [...areas, ...repositories].find((option) => option.value === selected) ?? areas[0];
  const text = query.trim().toLowerCase();
  const matching = <T extends { label: string }>(options: T[]) => options.filter((option) => option.label.toLowerCase().includes(text));
  const groups = [{ id: "areas", options: matching(areas) }, { id: "repositories", options: matching(repositories) }];
  return (
    <ScopePicker
      name={msg("Repository")}
      label={current.label}
      icon={current.icon}
      placeholder={msg("Search repositories")}
      query={query}
      onQueryChange={setQuery}
      groups={groups.some((group) => group.options.length) ? groups : [{ id: "empty", options: [], note: msg("No repositories found") }]}
      selected={selected}
      onSelect={(next) => onSelect(next === inSpace ? "" : next)}
    />
  );
}
