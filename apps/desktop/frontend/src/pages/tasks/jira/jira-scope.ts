import type { JiraProject } from "./types";

export function matchProjects(projects: readonly JiraProject[], text: string) {
  const query = text.trim().toLowerCase();
  if (!query) return [...projects];
  const rank = (project: JiraProject) => {
    const key = project.key.toLowerCase();
    return key === query ? 0 : key.startsWith(query) ? 1 : 2;
  };
  return projects
    .filter((project) => project.key.toLowerCase().includes(query) || project.name.toLowerCase().includes(query))
    .sort((a, b) => rank(a) - rank(b));
}

export function creatableChoices(projects: readonly JiraProject[], allowed: readonly string[] | undefined, text: string) {
  const found = matchProjects(projects, text);
  if (!allowed) return { open: found, denied: [] };
  const keys = new Set(allowed);
  return {
    open: found.filter((project) => keys.has(project.key)),
    denied: text.trim() || !allowed.length ? found.filter((project) => !keys.has(project.key)) : [],
  };
}

export function startingProject(projects: readonly JiraProject[], allowed: readonly string[] | undefined, wanted: readonly string[]) {
  const open = allowed?.length ? projects.filter((project) => allowed.includes(project.key)) : projects;
  for (const key of wanted) {
    const project = open.find((item) => item.key === key);
    if (project) return project;
  }
  return open[0] ?? projects[0] ?? null;
}
