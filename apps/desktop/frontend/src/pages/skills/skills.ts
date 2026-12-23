import { queryOptions } from "@tanstack/react-query";
import { api } from "../../shared/api/client";
import { queryClient } from "../../shared/api/query-client";

export type SkillKind = "home" | "project" | "plugin";

export type SkillSource = {
  id: string;
  label: string;
  folder: string;
  path: string;
  kind: SkillKind;
  agents: string[];
  projectId?: string;
  project?: string;
  writable: boolean;
  exists: boolean;
  count: number;
};

export type Skill = {
  path: string;
  name: string;
  description: string;
  kind: SkillKind;
  agents: string[];
  sources: string[];
  locations: string[];
  plugin?: string;
  projectId?: string;
  project?: string;
  managed: boolean;
  updated?: string;
};

export type SkillCatalog = { skills: Skill[]; sources: SkillSource[] };
export type SkillFile = { content: string; mtime: string };
export type SkillCandidate = { id: string; name: string; description: string; content: string };
export type SkillPreview = { id: string; skills: SkillCandidate[] };
export type SkillInstallResult = { installed: string[]; failed: Record<string, string> };

export type SkillView = "all" | SkillKind;
export type SkillFilter = { view: SkillView; agent: string; project: string; search: string };

export const skillAgents = [
  { id: "claude", name: "Claude Code" },
  { id: "codex", name: "Codex" },
  { id: "antigravity", name: "Antigravity" },
];

export function agentNames(agents: string[]) {
  return skillAgents.filter(({ id }) => agents.includes(id)).map(({ name }) => name).join(", ");
}

export const skillsQuery = queryOptions({
  queryKey: ["skills", "list"],
  queryFn: ({ signal }) => api<SkillCatalog>("skills/list", {}, signal),
  refetchOnWindowFocus: true,
});

export function skillFileQuery(path: string) {
  return queryOptions({
    queryKey: ["skills", "file", path],
    queryFn: ({ signal }) => api<SkillFile>("skills/read", { path }, signal),
    staleTime: 0,
  });
}

export async function refreshSkills() {
  void queryClient.invalidateQueries({ queryKey: ["composer-skills"] });
  await queryClient.invalidateQueries({ queryKey: skillsQuery.queryKey });
}

export function matchSkills(skills: Skill[], { agent, project, search }: Omit<SkillFilter, "view">) {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  return skills.filter((skill) => {
    if (agent && !skill.agents.includes(agent)) return false;
    if (project && skill.projectId !== project) return false;
    const text = [skill.name, skill.description, skill.plugin, skill.project].join(" ").toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

export function visibleSources(sources: SkillSource[]) {
  return sources.filter((source) => source.exists || source.kind === "home");
}
