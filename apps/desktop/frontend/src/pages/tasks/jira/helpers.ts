import type { CSSProperties } from "react";
import type {
  JiraBoardConfig,
  JiraCreateFieldAllowedValue,
  JiraIssue,
  JiraProjectStatusOrder,
  JiraSortColumn,
  JiraSortDirection,
  JiraStatus,
  JiraTransition,
  JiraViewMode,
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
  widths: readonly [number, number, number];
};

export const JIRA_LIST_COLUMNS: readonly JiraListColumn[] = [
  { id: "key", label: "Key", locked: true, defaultVisible: true, width: "100px", widths: [90, 96, 104] },
  { id: "title", label: "Issue", locked: true, defaultVisible: true, width: "minmax(220px, 1fr)", widths: [180, 180, 180] },
  { id: "status", label: "Status", defaultVisible: true, width: "140px", widths: [128, 132, 144] },
  { id: "priority", label: "Priority", defaultVisible: true, width: "110px", widths: [92, 120, 132] },
  { id: "assignee", label: "Assignee", defaultVisible: true, width: "150px", widths: [0, 136, 160] },
  { id: "parent", label: "Parent", defaultVisible: false, width: "140px", widths: [150, 150, 150] },
  { id: "sprint", label: "Sprint", defaultVisible: false, width: "120px", widths: [110, 110, 110] },
  { id: "storyPoints", label: "Points", defaultVisible: false, width: "68px", widths: [60, 60, 60] },
  { id: "originalEstimate", label: "Estimate", defaultVisible: false, width: "86px", widths: [88, 88, 88] },
  { id: "remainingEstimate", label: "Remaining", defaultVisible: false, width: "86px", widths: [88, 88, 88] },
  { id: "updated", label: "Updated", defaultVisible: true, width: "100px", widths: [92, 108, 128] },
];

const COLUMNS_STORAGE_KEY = "soviff.jira.list-columns.v1";
const PROJECT_STORAGE_KEY = "soviff.jira.selected-project.v1";
const VIEW_MODE_STORAGE_KEY = "soviff.jira.view-mode.v1";
const SAVED_PRESETS_STORAGE_KEY = "soviff.jira.saved-presets.v1";

export type JiraSavedPreset = {
  id: string;
  name: string;
  projectKey: string;
  filter: string;
  statuses: string[];
  currentSprint: boolean;
  query: string;
  favouriteFilterId: string;
};

export function loadSavedJiraPresets(site=""): JiraSavedPreset[] {
  try {
    const raw = localStorage.getItem(SAVED_PRESETS_STORAGE_KEY+(site?":"+site:""));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (p): p is JiraSavedPreset =>
        Boolean(p && typeof p === "object" && typeof p.id === "string" && typeof p.name === "string"),
    );
  } catch {
    return [];
  }
}

export function saveSavedJiraPresets(presets: readonly JiraSavedPreset[],site="") {
  try {
    localStorage.setItem(SAVED_PRESETS_STORAGE_KEY+(site?":"+site:""), JSON.stringify(presets));
  } catch {
    return;
  }
}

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
    return;
  }
}

export function loadSavedProjectKey(store: string): string {
  try {
    return localStorage.getItem(PROJECT_STORAGE_KEY + ":" + store) ?? "";
  } catch {
    return "";
  }
}

export function saveSelectedProjectKey(key: string, store: string) {
  try {
    localStorage.setItem(PROJECT_STORAGE_KEY + ":" + store, key);
  } catch {
    return;
  }
}

export function loadSavedViewMode(): JiraViewMode {
  try {
    const saved = localStorage.getItem(VIEW_MODE_STORAGE_KEY);
    return saved === "list" || saved === "time" ? saved : "board";
  } catch {
    return "board";
  }
}

export function saveViewMode(mode: JiraViewMode) {
  try {
    localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode);
  } catch {
    return;
  }
}

export function loadJiraState<T>(name: string, site: string, fallback: T): T {
  try {
    const raw = localStorage.getItem("soviff.jira." + name + "." + site);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

export function saveJiraState(name: string, site: string, value: unknown) {
  try {
    localStorage.setItem("soviff.jira." + name + "." + site, JSON.stringify(value));
  } catch {
    return;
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
      bg: "bg-status-success/10",
      text: "text-status-success-text",
      dot: "bg-status-success",
      border: "border-status-success/30",
    };
  }
  if (key === "indeterminate") {
    return {
      bg: "bg-agent-working/10",
      text: "text-agent-working",
      dot: "bg-agent-working",
      border: "border-agent-working/30",
    };
  }
  return {
    bg: "bg-muted/40",
    text: "text-muted-foreground",
    dot: "bg-muted-foreground/70",
    border: "border-border/50",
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

export function formatRelativeDate(iso?: string, locale?: string, now = Date.now()): string {
  if (!iso) return "—";
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return iso.slice(0, 10);
  const diffSec = Math.max(0, Math.floor((now - ts) / 1000));
  const resolvedLocale =
    locale ||
    (typeof document !== "undefined" && document.documentElement.lang) ||
    (typeof navigator !== "undefined" && navigator.language) ||
    "en";
  try {
    const rtf = new Intl.RelativeTimeFormat(resolvedLocale, { numeric: "auto" });
    if (diffSec < 60) return rtf.format(0, "second");
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return rtf.format(-diffMin, "minute");
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return rtf.format(-diffHr, "hour");
    const diffDay = Math.floor(diffHr / 24);
    if (diffDay < 60) return rtf.format(-diffDay, "day");
    const diffMonth = Math.floor(diffDay / 30);
    if (diffMonth < 12) return rtf.format(-diffMonth, "month");
    return iso.slice(0, 10);
  } catch {
    if (diffSec < 60) return "just now";
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h ago`;
    const diffDay = Math.floor(diffHr / 24);
    if (diffDay < 60) return `${diffDay}d ago`;
    return iso.slice(0, 10);
  }
}

type IssueWorkspace = {
  isArchived?: boolean;
  branch?: string;
  linkedItems?: ReadonlyArray<{ url?: string; identifier?: string }>;
};

export function workspaceForIssue(issue: Pick<JiraIssue, "key" | "url">) {
  const key = issue.key.toLowerCase();
  const url = (issue.url || "").toLowerCase();
  const branch = /^[a-z][a-z0-9_]*-\d+$/.test(key) ? new RegExp(`(?:^|[^a-z0-9])${key}(?![a-z0-9])`, "i") : undefined;
  return (ws: IssueWorkspace) => !ws.isArchived && (
    !!(ws.branch && branch?.test(ws.branch)) ||
    !!ws.linkedItems?.some((item) => item.identifier?.toLowerCase() === key || (url && item.url?.toLowerCase() === url))
  );
}

export function issueMatchesWorkspace(issue: Pick<JiraIssue, "key" | "url">, workspaces: readonly IssueWorkspace[]) {
  return workspaces.some(workspaceForIssue(issue));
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

export type JiraBoardLane = { id: string; name: string; issues: JiraIssue[] };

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

export function buildJiraIssuePrompt(issue: Pick<JiraIssue, "key" | "title" | "url" | "description">): string {
  const description = issue.description?.trim();
  return `Complete Jira issue ${issue.key}: ${issue.title}\n\n${issue.url}${description ? `\n\n${description}` : ""}`;
}

export function jiraIssueKind(name = "", subtask = false) {
  if (/epic|эпик/i.test(name)) return "epic";
  if (/bug|defect|ошибк|дефект|баг/i.test(name)) return "bug";
  if (/story|improvement|feature|истори|улучшен|функци/i.test(name)) return "story";
  if (/question|support|incident|request|вопрос|запрос|обращен|инцидент/i.test(name)) return "question";
  return subtask || /sub-?task|подзадач/i.test(name) ? "subtask" : "task";
}

export function groupIssuesByLane(
  issues: readonly JiraIssue[],
  config?: Pick<JiraBoardConfig, "laneStrategy" | "lanes">,
  laneByKey?: Record<string, string>,
): JiraBoardLane[] {
  const strategy = (config?.laneStrategy ?? "").toLowerCase();
  const pick = (issue: JiraIssue): [string, string] => {
    if (strategy === "custom") {
      const id = laneByKey?.[issue.key] ?? "";
      return [id, config?.lanes.find((lane) => lane.id === id)?.name ?? ""];
    }
    if (strategy.startsWith("project")) return [issue.project.key, issue.project.name || issue.project.key];
    if (strategy.startsWith("assignee")) return [issue.assignee?.accountId ?? "", issue.assignee?.displayName ?? ""];
    if (strategy.startsWith("epic")) return [issue.epic?.key ?? "", issue.epic?.title || issue.epic?.key || ""];
    if (strategy.startsWith("parent") || strategy.startsWith("story"))
      return [issue.parent?.key ?? "", issue.parent ? issue.parent.key + " " + issue.parent.title : ""];
    return ["", ""];
  };
  const lanes = new Map<string, JiraBoardLane>();
  if (strategy === "custom") for (const lane of config?.lanes ?? []) lanes.set(lane.id, { id: lane.id, name: lane.name, issues: [] });
  for (const issue of issues) {
    const [id, name] = pick(issue);
    let lane = lanes.get(id);
    if (!lane) lanes.set(id, (lane = { id, name, issues: [] }));
    lane.issues.push(issue);
  }
  const shown = [...lanes.values()].filter((lane) => lane.issues.length);
  return strategy === "custom" ? shown : [...shown.filter((lane) => lane.id), ...shown.filter((lane) => !lane.id)];
}

export const needsTransitionForm = (transition: JiraTransition) =>
  (transition.fields ?? []).some((field) => field.required || field.key === "resolution");

export function withStatusTimes(issues: readonly JiraIssue[], times: Readonly<Record<string, string>> = {}): JiraIssue[] {
  return issues.map((issue) => {
    const at = times[issue.key];
    return at && !(Date.parse(issue.statusSince ?? "") >= Date.parse(at)) ? { ...issue, statusSince: at } : issue;
  });
}

export const daysSince = (iso?: string, now = Date.now()) => {
  const at = Date.parse(iso ?? "");
  return Number.isNaN(at) ? 0 : Math.max(0, Math.floor((now - at) / 86_400_000));
};

const LIST_GRID_GAP_PX = 12;
const LIST_ROW_PADDING_PX = 32;
const LIST_ACTION_WIDTH_PX = 118;

export function jiraListMinWidth(columns: readonly Pick<JiraListColumn, "width">[]): number {
  const columnsWidth = columns.reduce((sum, column) => {
    const match = column.width.match(/(\d+)px/);
    return sum + (match ? Number(match[1]) : 0);
  }, 0);
  return columnsWidth + LIST_ACTION_WIDTH_PX + columns.length * LIST_GRID_GAP_PX + LIST_ROW_PADDING_PX;
}

const priorityTones: [RegExp, string][] = [
  [/^(highest|high|blocker|critical|major|высочайший|высокий|блокирующий|критический|важный|срочный)$/i, "text-jira-priority-high"],
  [/^(medium|normal|средний|обычный|нормальный)$/i, "text-jira-priority-medium"],
  [/^(lowest|low|minor|trivial|низший|низкий|незначительный|тривиальный)$/i, "text-jira-priority-low"],
];

export function jiraPriorityTone(name = "") {
  return priorityTones.find(([names]) => names.test(name))?.[1] ?? "text-muted-foreground";
}

export function jiraListColumnVisibility(column: JiraListColumnId): string | undefined {
  return column === "assignee" ? "@max-5xl:!hidden" : undefined;
}

const ACTION_WIDTH = 104;

export function jiraListGridStyle(columns: readonly JiraListColumn[], keyIndent = 0): CSSProperties & Record<string, string> {
  const style: Record<string, string> = {};
  (["md", "lg", "xl"] as const).forEach((size, tier) => {
    const shown = columns.filter(({ widths }) => widths[tier] > 0);
    const width = ({ id, widths }: JiraListColumn) => widths[tier] + (id === "key" ? keyIndent : 0);
    const tracks = shown.map((column) => (column.id === "title" ? "minmax(180px,1fr)" : `${width(column)}px`));
    const widths = shown.map((column) => width(column) + 12);
    style[`--jira-cols-${size}`] = [...tracks, `${ACTION_WIDTH}px`].join(" ");
    style[`--jira-min-${size}`] = `${widths.reduce((sum, width) => sum + width, ACTION_WIDTH + 24)}px`;
  });
  return style as CSSProperties & Record<string, string>;
}

export type JiraIssueSection = {
  key: string;
  label: string;
  issues: JiraIssue[];
};

export function groupJiraIssuesByStatus(
  issues: readonly JiraIssue[],
  statusOrder?: JiraProjectStatusOrder,
  statusDirection: JiraSortDirection = "asc",
): JiraIssueSection[] {
  const sections = new Map<string, JiraIssueSection>();
  for (const issue of issues) {
    const key = `status:${issue.status.name}`;
    const existing = sections.get(key);
    if (existing) {
      existing.issues.push(issue);
    } else {
      sections.set(key, { key, label: issue.status.name, issues: [issue] });
    }
  }
  const ranks = new Map<string, number>();
  for (const [columnIndex, statusIds] of (statusOrder?.statusIdsByColumn ?? []).entries()) {
    for (const statusId of statusIds) {
      if (!ranks.has(statusId)) {
        ranks.set(statusId, columnIndex);
      }
    }
  }
  const sectionRank = (section: JiraIssueSection): number => {
    let rank = Number.POSITIVE_INFINITY;
    for (const issue of section.issues) {
      rank = Math.min(rank, ranks.get(issue.status.id) ?? Number.POSITIVE_INFINITY);
    }
    return rank;
  };
  const sorted = [...sections.values()].sort((a, b) => {
    const rankA = sectionRank(a);
    const rankB = sectionRank(b);
    if (rankA !== rankB) return rankA - rankB;
    const catA = statusCategoryRank(a.issues[0]?.status.categoryKey ?? "");
    const catB = statusCategoryRank(b.issues[0]?.status.categoryKey ?? "");
    return catA !== catB ? catA - catB : a.label.localeCompare(b.label);
  });
  return statusDirection === "desc" ? sorted.reverse() : sorted;
}

export type JiraIssueNode = { issue: JiraIssue; children: JiraIssueNode[]; matched: boolean };

const treeKey = (issue: Pick<JiraIssue, "siteId">, key: string) => `${issue.siteId ?? ""}:${key}`;

export function nestJiraIssues(issues: readonly JiraIssue[], subtasks: readonly JiraIssue[] = []): JiraIssueNode[] {
  const nodes = new Map<string, JiraIssueNode>();
  for (const issue of issues) nodes.set(treeKey(issue, issue.key), { issue, children: [], matched: true });
  for (const issue of subtasks) {
    const key = treeKey(issue, issue.key);
    if (!nodes.has(key) && issue.parent && nodes.has(treeKey(issue, issue.parent.key))) nodes.set(key, { issue, children: [], matched: false });
  }
  const parentOf = (node: JiraIssueNode) => node.issue.parent && nodes.get(treeKey(node.issue, node.issue.parent.key));
  const roots: JiraIssueNode[] = [];
  for (const node of nodes.values()) {
    const seen = new Set([node]);
    let ancestor = parentOf(node);
    while (ancestor && !seen.has(ancestor)) {
      seen.add(ancestor);
      ancestor = parentOf(ancestor);
    }
    const parent = ancestor ? undefined : parentOf(node);
    (parent?.children ?? roots).push(node);
  }
  return roots;
}

export type JiraIssueRow = { issue: JiraIssue; depth: number; open?: boolean };

const matchedCount = (node: JiraIssueNode): number =>
  node.children.reduce((sum, child) => sum + matchedCount(child), node.matched ? 1 : 0);

export function jiraIssueRows(nodes: readonly JiraIssueNode[], toggled: ReadonlyMap<string, boolean>, depth = 0): JiraIssueRow[] {
  return nodes.flatMap((node) => {
    if (!node.children.length) return [{ issue: node.issue, depth }];
    const open = toggled.get(jiraIssueId(node.issue)) ?? node.children.some((child) => matchedCount(child) > 0);
    return [{ issue: node.issue, depth, open }, ...(open ? jiraIssueRows(node.children, toggled, depth + 1) : [])];
  });
}

export const countJiraIssues = (nodes: readonly JiraIssueNode[]) => nodes.reduce((sum, node) => sum + matchedCount(node), 0);

export const jiraIssueId = (issue: JiraIssue) => `${issue.siteId ?? "site"}:${issue.id || issue.key}`;

export function findIssueWorkspaces<W extends IssueWorkspace>(issue: Pick<JiraIssue, "key" | "url">, workspaces: readonly W[]): W[] {
  return workspaces.filter(workspaceForIssue(issue));
}
