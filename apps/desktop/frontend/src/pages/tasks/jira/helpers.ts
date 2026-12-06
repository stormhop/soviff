import type {
  JiraCreateFieldAllowedValue,
  JiraIssue,
  JiraProjectStatusOrder,
  JiraSortColumn,
  JiraSortDirection,
  JiraStatus,
} from "./types";

export type JiraListColumnId =
  | "key"
  | "title"
  | "status"
  | "priority"
  | "assignee"
  | "parent"
  | "sprint"
  | "storyPoints"
  | "originalEstimate"
  | "remainingEstimate"
  | "updated";

export type JiraListColumn = {
  id: JiraListColumnId;
  label: string;
  locked?: boolean;
  defaultVisible: boolean;
  width: string;
};

export const JIRA_LIST_COLUMNS: readonly JiraListColumn[] = [
  { id: "key", label: "Key", locked: true, defaultVisible: true, width: "100px" },
  { id: "title", label: "Issue", locked: true, defaultVisible: true, width: "minmax(220px, 1fr)" },
  { id: "status", label: "Status", defaultVisible: true, width: "140px" },
  { id: "priority", label: "Priority", defaultVisible: true, width: "110px" },
  { id: "assignee", label: "Assignee", defaultVisible: true, width: "150px" },
  { id: "parent", label: "Parent", defaultVisible: false, width: "140px" },
  { id: "sprint", label: "Sprint", defaultVisible: false, width: "120px" },
  { id: "storyPoints", label: "Points", defaultVisible: false, width: "68px" },
  { id: "originalEstimate", label: "Estimate", defaultVisible: false, width: "86px" },
  { id: "remainingEstimate", label: "Remaining", defaultVisible: false, width: "86px" },
  { id: "updated", label: "Updated", defaultVisible: true, width: "100px" },
];

const COLUMNS_STORAGE_KEY = "hunklo.jira.list-columns.v1";
const PROJECT_STORAGE_KEY = "hunklo.jira.selected-project.v1";
const VIEW_MODE_STORAGE_KEY = "hunklo.jira.view-mode.v1";

export function defaultJiraListColumnIds(): Set<JiraListColumnId> {
  return new Set(JIRA_LIST_COLUMNS.filter((c) => c.defaultVisible).map((c) => c.id));
}

export function loadJiraListColumnIds(): Set<JiraListColumnId> {
  try {
    const raw = localStorage.getItem(COLUMNS_STORAGE_KEY);
    if (!raw) return defaultJiraListColumnIds();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return defaultJiraListColumnIds();
    const ids = new Set<JiraListColumnId>(
      parsed.filter((id): id is JiraListColumnId =>
        JIRA_LIST_COLUMNS.some((col) => col.id === id),
      ),
    );
    for (const col of JIRA_LIST_COLUMNS) {
      if (col.locked) ids.add(col.id);
    }
    return ids;
  } catch {
    return defaultJiraListColumnIds();
  }
}

export function saveJiraListColumnIds(ids: ReadonlySet<JiraListColumnId>) {
  try {
    localStorage.setItem(COLUMNS_STORAGE_KEY, JSON.stringify([...ids]));
  } catch {
    // ignore storage errors
  }
}

export function loadSavedProjectKey(): string {
  try {
    return localStorage.getItem(PROJECT_STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

export function saveSelectedProjectKey(key: string) {
  try {
    localStorage.setItem(PROJECT_STORAGE_KEY, key);
  } catch {
    // ignore
  }
}

export function loadSavedViewMode(): "list" | "board" {
  try {
    return localStorage.getItem(VIEW_MODE_STORAGE_KEY) === "board" ? "board" : "list";
  } catch {
    return "list";
  }
}

export function saveViewMode(mode: "list" | "board") {
  try {
    localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode);
  } catch {
    // ignore
  }
}

export function jiraStatusTone(status?: JiraStatus): {
  bg: string;
  text: string;
  dot: string;
  border: string;
} {
  const key = (status?.categoryKey || "").toLowerCase();
  if (key === "done") {
    return {
      bg: "bg-emerald-500/12",
      text: "text-emerald-600 dark:text-emerald-400",
      dot: "bg-emerald-500",
      border: "border-emerald-500/25",
    };
  }
  if (key === "indeterminate") {
    return {
      bg: "bg-blue-500/12",
      text: "text-blue-600 dark:text-blue-400",
      dot: "bg-blue-500",
      border: "border-blue-500/25",
    };
  }
  return {
    bg: "bg-muted/70",
    text: "text-muted-foreground",
    dot: "bg-muted-foreground/70",
    border: "border-border",
  };
}

export function formatJiraEstimate(seconds?: number): string {
  if (seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return "—";
  if (seconds === 0) return "0m";
  const totalMinutes = Math.round(seconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0 && minutes > 0) return `${hours}h ${minutes}m`;
  if (hours > 0) return `${hours}h`;
  return `${minutes}m`;
}

export function formatRelativeDate(iso?: string): string {
  if (!iso) return "—";
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return iso.slice(0, 10);
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 14) return `${diffDay}d ago`;
  return iso.slice(0, 10);
}

export function sortJiraIssues(
  issues: readonly JiraIssue[],
  column: JiraSortColumn,
  direction: JiraSortDirection,
): JiraIssue[] {
  const factor = direction === "asc" ? 1 : -1;
  return [...issues].sort((a, b) => {
    let cmp = 0;
    switch (column) {
      case "key":
        cmp = a.key.localeCompare(b.key, undefined, { numeric: true });
        break;
      case "title":
        cmp = a.title.localeCompare(b.title);
        break;
      case "status":
        cmp = statusCategoryRank(a.status.categoryKey) - statusCategoryRank(b.status.categoryKey) ||
          a.status.name.localeCompare(b.status.name);
        break;
      case "priority":
        cmp = (a.priority?.name ?? "zzz").localeCompare(b.priority?.name ?? "zzz");
        break;
      case "assignee":
        cmp = (a.assignee?.displayName ?? "zzz").localeCompare(b.assignee?.displayName ?? "zzz");
        break;
      case "updated":
      default:
        cmp = a.updatedAt.localeCompare(b.updatedAt);
        break;
    }
    return cmp * factor;
  });
}

function statusCategoryRank(categoryKey: string): number {
  switch (categoryKey.toLowerCase()) {
    case "new":
      return 0;
    case "indeterminate":
      return 1;
    case "done":
      return 2;
    default:
      return 3;
  }
}

export type JiraBoardGroup = {
  id: string;
  name: string;
  categoryKey: string;
  statusIds: string[];
  issues: JiraIssue[];
};

export function groupIssuesForBoard(
  issues: readonly JiraIssue[],
  statusOrder?: JiraProjectStatusOrder,
): JiraBoardGroup[] {
  if (statusOrder?.columns && statusOrder.columns.length > 0) {
    const groups: JiraBoardGroup[] = statusOrder.columns.map((col, idx) => ({
      id: `board-col-${idx}-${col.name}`,
      name: col.name,
      categoryKey: "new",
      statusIds: col.statusIds,
      issues: [],
    }));
    const overflow = new Map<string, JiraBoardGroup>();
    for (const issue of issues) {
      const target = groups.find((g) => g.statusIds.includes(issue.status.id));
      if (target) {
        target.issues.push(issue);
        if (target.issues.length === 1) {
          target.categoryKey = issue.status.categoryKey;
        }
      } else {
        const key = issue.status.id || issue.status.name;
        let group = overflow.get(key);
        if (!group) {
          group = {
            id: `status-${key}`,
            name: issue.status.name,
            categoryKey: issue.status.categoryKey,
            statusIds: [issue.status.id],
            issues: [],
          };
          overflow.set(key, group);
        }
        group.issues.push(issue);
      }
    }
    return [...groups, ...overflow.values()];
  }

  const byStatus = new Map<string, JiraBoardGroup>();
  for (const issue of issues) {
    const key = issue.status.id || issue.status.name;
    let group = byStatus.get(key);
    if (!group) {
      group = {
        id: `status-${key}`,
        name: issue.status.name,
        categoryKey: issue.status.categoryKey,
        statusIds: [issue.status.id],
        issues: [],
      };
      byStatus.set(key, group);
    }
    group.issues.push(issue);
  }
  return [...byStatus.values()].sort(
    (a, b) =>
      statusCategoryRank(a.categoryKey) - statusCategoryRank(b.categoryKey) ||
      a.name.localeCompare(b.name),
  );
}

export function allowedValueOptions(values: readonly JiraCreateFieldAllowedValue[]) {
  const seen = new Set<string>();
  const options: { value: string; label: string }[] = [];
  for (const av of values) {
    const value = av.id || av.value || av.name || "";
    if (!value || seen.has(value)) continue;
    seen.add(value);
    options.push({ value, label: av.name || av.value || av.id || "" });
  }
  return options;
}
