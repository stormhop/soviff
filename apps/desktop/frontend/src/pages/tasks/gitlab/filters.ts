export type ReviewState = "opened" | "closed" | "merged" | "all";
export type ReviewRole = "assigned" | "review" | "author" | "all";
export type PipelineFilter = "failed" | "passed" | "running" | "none" | "";
export type Sort = "recent" | "oldest" | "created" | "title";

export type TextFilters = {
  author: string;
  assignee: string;
  reviewer: string;
  labels: string;
  milestone: string;
  sourceBranch: string;
  targetBranch: string;
};

export function isUserField(field: keyof TextFilters) {
  return field === "author" || field === "reviewer" || field === "assignee";
}

export function username(value: string) {
  return value.trim().replace(/^@/, "").trim();
}

export type MergeFilters = TextFilters & {
  draft: "yes" | "no" | "";
  ci: PipelineFilter;
  openThreads: boolean;
};

export type MergeRequestFilter = Partial<TextFilters> & {
  state: ReviewState;
  draft?: boolean;
  orderBy: "updated_at" | "created_at" | "title";
  sort: "asc" | "desc";
};

export const emptyFilters: MergeFilters = {
  author: "",
  assignee: "",
  reviewer: "",
  labels: "",
  milestone: "",
  sourceBranch: "",
  targetBranch: "",
  draft: "",
  ci: "",
  openThreads: false,
};

export function serverFilter(state: ReviewState, values: MergeFilters, sort: Sort): MergeRequestFilter {
  const { ci, openThreads, draft, ...fields } = values;
  return {
    ...Object.fromEntries(
      Object.entries(fields)
        .filter(([, value]) => value.trim())
        .map(([k, v]) => [k, v.trim()]),
    ),
    state,
    ...(draft && { draft: draft === "yes" }),
    orderBy: sort === "title" ? "title" : sort === "created" ? "created_at" : "updated_at",
    sort: sort === "oldest" || sort === "title" ? "asc" : "desc",
  };
}

const scopedField = { assigned: "assignee", review: "reviewer", author: "author" } as const;

export function forRole(role: ReviewRole, filters: MergeFilters) {
  return role === "all" ? filters : { ...filters, [scopedField[role]]: "" };
}

export function roleAfterEdit(role: ReviewRole, filters: MergeFilters, explicitRole = true): ReviewRole {
  if (!explicitRole && (filters.author.trim() || filters.assignee.trim() || filters.reviewer.trim())) return "all";
  return role !== "all" && filters[scopedField[role]].trim() ? "all" : role;
}

export function ciGroup(status: string | undefined): PipelineFilter {
  switch (status?.toLowerCase()) {
    case "failed":
    case "failure":
    case "error":
    case "canceled":
    case "cancelled":
      return "failed";
    case "passed":
    case "success":
      return "passed";
    case "running":
    case "created":
    case "pending":
    case "expected":
    case "preparing":
    case "scheduled":
    case "waiting_for_resource":
    case "waiting_for_callback":
      return "running";
    case "":
    case undefined:
      return "none";
    default:
      return "";
  }
}

export function matchesPage(
  row: { checks?: string; openThreads?: number },
  filters: Pick<MergeFilters, "ci" | "openThreads">,
) {
  return (!filters.ci || ciGroup(row.checks) === filters.ci) && (!filters.openThreads || !!row.openThreads);
}

export type MergeQuery = {
  role: ReviewRole;
  state: ReviewState;
  sort: Sort;
  filters: MergeFilters;
};

export const defaultMergeQuery: MergeQuery = {
  state: "opened",
  role: "assigned",
  sort: "recent",
  filters: emptyFilters,
};

export type SavedSearch = { name: string; text: string; options: MergeQuery };

export function parseSearches(raw: string | null): SavedSearch[] {
  try {
    const data = JSON.parse(raw || "[]");
    if (!Array.isArray(data)) return [];
    return data.filter((entry) => {
      const flags = entry?.options;
      const filters = flags?.filters;
      return (
        typeof entry?.name === "string" &&
        entry.name.trim() &&
        typeof entry.text === "string" &&
        ["opened", "merged", "closed", "all"].includes(flags?.state) &&
        ["assigned", "review", "author", "all"].includes(flags.role) &&
        ["recent", "oldest", "created", "title"].includes(flags.sort) &&
        ["", "yes", "no"].includes(filters?.draft) &&
        ["", "failed", "passed", "running", "none"].includes(filters.ci) &&
        Object.keys(filters).length === Object.keys(emptyFilters).length &&
        Object.entries(emptyFilters).every(([key, initial]) => typeof filters[key] === typeof initial)
      );
    });
  } catch {
    return [];
  }
}
