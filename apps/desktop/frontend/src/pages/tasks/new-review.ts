export type ComparedCommit = { sha: string; message: string; author: string; date: string };
export type Comparison = {
  commits: ComparedCommit[];
  total: number;
  files: number;
  limited?: boolean;
  existing?: { url: string; number: number };
};
export type ReviewTemplate = { file: string; name: string; body?: string };
export type ReviewForm = {
  defaultBranch: string;
  templates: ReviewTemplate[];
  triage: boolean;
  squash?: string;
  removeSource?: boolean;
};

export function startingBase(baseRef: string | undefined, defaultBranch: string, head: string) {
  const base = (baseRef ?? "").replace(/^(refs\/remotes\/)?origin\//, "");
  if (base && base !== head && !/^[0-9a-f]{40,64}$/.test(base)) return base;
  return defaultBranch === head ? "" : defaultBranch;
}

export function suggestedText(comparison: Comparison | undefined, template: ReviewTemplate | undefined) {
  const commits = comparison?.commits ?? [];
  const first = commits.at(-1);
  const [title = "", ...rest] = (first?.message ?? "").split("\n");
  return {
    title: title.trim(),
    body: template?.body || (commits.length === 1 ? rest.join("\n").trim() : ""),
  };
}

export const defaultTemplate = (templates: readonly ReviewTemplate[]) =>
  templates.find((template) => /^(default|pull_request_template)$/i.test(template.name)) ?? (templates.length === 1 ? templates[0] : undefined);
