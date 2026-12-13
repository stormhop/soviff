import { describe, expect, it } from "vitest";
import {
  allowedValueOptions,
  buildJiraBranchName,
  buildJiraIssuePrompt,
  classifyJiraTransition,
  findIssueWorkspaces,
  formatJiraEstimate,
  formatRelativeDate,
  groupIssuesForBoard,
  groupJiraIssuesByStatus,
  issueMatchesWorkspace,
  JIRA_LIST_COLUMNS,
  jiraListGridStyle,
  jiraListMinWidth,
  jiraPriorityTone,
  jiraSelfUser,
  jiraStatusTone,
  jiraTransitionFieldValue,
  loadSavedJiraPresets,
  parseJiraLabels,
  saveSavedJiraPresets,
  sortJiraIssues,
} from "./helpers";
import type { JiraIssue } from "./types";

function makeIssue(partial: Partial<JiraIssue> & { key: string }): JiraIssue {
  return {
    id: partial.key,
    title: partial.title ?? partial.key,
    url: `https://acme.atlassian.net/browse/${partial.key}`,
    project: { id: "1", key: "ENG", name: "Engineering" },
    issueType: { id: "1", name: "Task" },
    status: partial.status ?? {
      id: "1",
      name: "To Do",
      categoryKey: "new",
      categoryName: "To Do",
    },
    labels: [],
    updatedAt: partial.updatedAt ?? "2026-12-06T12:00:00Z",
    createdAt: "2026-12-01T12:00:00Z",
    ...partial,
  };
}

describe("Jira helpers", () => {
  it("formats estimates cleanly", () => {
    expect(formatJiraEstimate(undefined)).toBe("—");
    expect(formatJiraEstimate(0)).toBe("0m");
    expect(formatJiraEstimate(1800)).toBe("30m");
    expect(formatJiraEstimate(3600)).toBe("1h");
    expect(formatJiraEstimate(5400)).toBe("1h 30m");
  });

  it("maps status categories to semantic tones", () => {
    expect(jiraStatusTone({ id: "1", name: "Done", categoryKey: "done", categoryName: "Done" }).dot).toBe("bg-status-success");
    expect(jiraStatusTone({ id: "2", name: "In Progress", categoryKey: "indeterminate", categoryName: "In Progress" }).dot).toBe("bg-agent-working");
    expect(jiraStatusTone({ id: "3", name: "To Do", categoryKey: "new", categoryName: "To Do" }).dot).toContain("muted");
  });

  it("sorts issues numerically by key and by updated date", () => {
    const list = [
      makeIssue({ key: "ENG-10", updatedAt: "2026-12-05T10:00:00Z" }),
      makeIssue({ key: "ENG-2", updatedAt: "2026-12-06T10:00:00Z" }),
    ];
    expect(sortJiraIssues(list, "key", "asc").map((i) => i.key)).toEqual(["ENG-2", "ENG-10"]);
    expect(sortJiraIssues(list, "updated", "desc").map((i) => i.key)).toEqual(["ENG-2", "ENG-10"]);
  });

  it("groups issues for board using status order when provided", () => {
    const todo = makeIssue({
      key: "ENG-1",
      status: { id: "s1", name: "To Do", categoryKey: "new", categoryName: "To Do" },
    });
    const done = makeIssue({
      key: "ENG-2",
      status: { id: "s3", name: "Done", categoryKey: "done", categoryName: "Done" },
    });
    const groups = groupIssuesForBoard([done, todo], {
      statusIdsByColumn: [["s1"], ["s2"], ["s3"]],
      columns: [
        { name: "Backlog", statusIds: ["s1"] },
        { name: "In Progress", statusIds: ["s2"] },
        { name: "Done", statusIds: ["s3"] },
      ],
    });
    expect(groups.map((g) => `${g.name}:${g.issues.length}`)).toEqual([
      "Backlog:1",
      "In Progress:0",
      "Done:1",
    ]);
  });
});

describe("allowedValueOptions", () => {
  it("prefers ids for values and names for labels, skipping empty and duplicate entries", () => {
    expect(
      allowedValueOptions([
        { id: "10", name: "High" },
        { value: "web", name: "Web" },
        { name: "Mobile" },
        {},
        { id: "10", name: "Duplicate" },
      ]),
    ).toEqual([
      { value: "10", label: "High" },
      { value: "web", label: "Web" },
      { value: "Mobile", label: "Mobile" },
    ]);
  });
});

describe("formatRelativeDate", () => {
  it("formats recent timestamps in Russian and English locales", () => {
    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000 - 1000).toISOString();
    expect(formatRelativeDate(twoDaysAgo, "ru")).toBe("позавчера");
    expect(formatRelativeDate(twoDaysAgo, "en")).toBe("2 days ago");
    expect(formatRelativeDate(undefined)).toBe("—");
  });
});

describe("issueMatchesWorkspace", () => {
  it("matches active workspaces by branch or linked item and ignores archived ones", () => {
    const issue = makeIssue({ key: "SUP-42" });
    expect(
      issueMatchesWorkspace(issue, [{ branch: "feat/sup-42-fix", isArchived: false }]),
    ).toBe(true);
    expect(
      issueMatchesWorkspace(issue, [
        { linkedItems: [{ identifier: "SUP-42" }], isArchived: false },
      ]),
    ).toBe(true);
    expect(
      issueMatchesWorkspace(issue, [
        { linkedItems: [{ url: issue.url }], isArchived: false },
      ]),
    ).toBe(true);
    expect(
      issueMatchesWorkspace(issue, [{ branch: "sup-42", isArchived: true }]),
    ).toBe(false);
    expect(
      issueMatchesWorkspace(issue, [{ branch: "main", isArchived: false }]),
    ).toBe(false);
  });
});

describe("saved Jira presets", () => {
  it("persists and reloads presets from localStorage", () => {
    const storage = new Map<string, string>();
    const prev = globalThis.localStorage;
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => {
          storage.set(k, v);
        },
        removeItem: (k: string) => {
          storage.delete(k);
        },
      },
    });
    try {
      expect(loadSavedJiraPresets()).toEqual([]);
      const preset = {
        id: "p1",
        name: "My sprint",
        projectKey: "ENG",
        filter: "assigned",
        statuses: ["In Progress"],
        currentSprint: true,
        query: "bug",
        favouriteFilterId: "",
      };
      saveSavedJiraPresets([preset]);
      expect(loadSavedJiraPresets()).toEqual([preset]);
    } finally {
      Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        value: prev,
      });
    }
  });

  it("builds the suggested branch name and prompt from an issue", () => {
    const issue = makeIssue({ key: "ENG-42", title: "Fix login: SSO redirect loop!", description: "  Steps  " });
    expect(buildJiraBranchName(issue)).toBe("eng-42-fix-login-sso-redirect-loop");
    expect(buildJiraBranchName({ key: "ENG-1", title: "Привет" })).toBe("eng-1");
    expect(buildJiraIssuePrompt(issue)).toBe(
      "Complete Jira issue ENG-42: Fix login: SSO redirect loop!\n\nhttps://acme.atlassian.net/browse/ENG-42\n\nSteps",
    );
    expect(buildJiraIssuePrompt({ ...issue, description: "" })).toBe(
      "Complete Jira issue ENG-42: Fix login: SSO redirect loop!\n\nhttps://acme.atlassian.net/browse/ENG-42",
    );
  });

  it("parses comma-separated labels", () => {
    expect(parseJiraLabels(" backend, bug ,, ")).toEqual(["backend", "bug"]);
    expect(parseJiraLabels("")).toEqual([]);
  });

  it("finds the signed-in user for the issue site", () => {
    const status = {
      connected: true,
      activeSiteId: "a",
      sites: [
        { id: "a", siteUrl: "", email: "a@x", displayName: "Ann", accountId: "acc-a" },
        { id: "b", siteUrl: "", email: "b@x", displayName: "", accountId: "acc-b" },
      ],
    };
    expect(jiraSelfUser(status, "b")).toEqual({ accountId: "acc-b", displayName: "b@x" });
    expect(jiraSelfUser(status)).toEqual({ accountId: "acc-a", displayName: "Ann" });
    expect(jiraSelfUser({ ...status, connected: false }, "a")).toBeNull();
    expect(jiraSelfUser(undefined)).toBeNull();
  });

  it("classifies transitions by their required fields", () => {
    const to = { id: "3", name: "Done", categoryKey: "done", categoryName: "Done" };
    const resolution = {
      key: "resolution",
      name: "Resolution",
      required: true,
      allowedValues: [{ id: "10", name: "Fixed" }],
    };
    expect(classifyJiraTransition({ id: "1", name: "Done", to })).toEqual({ kind: "none" });
    expect(classifyJiraTransition({ id: "1", name: "Done", to, fields: [resolution] })).toEqual({
      kind: "form",
      fields: [resolution],
    });
    const free = { key: "customfield_1", name: "Root cause", required: true };
    expect(classifyJiraTransition({ id: "1", name: "Done", to, fields: [resolution, free] })).toEqual({
      kind: "unsupported",
      fields: [free],
    });
    expect(jiraTransitionFieldValue(resolution, "10")).toEqual({ id: "10" });
    expect(jiraTransitionFieldValue(resolution, "nope")).toBeNull();
  });

  it("sizes the list to its fixed columns so long titles truncate instead of scrolling sideways", () => {
    expect(jiraListMinWidth([{ width: "100px" }, { width: "minmax(220px, 1fr)" }, { width: "140px" }])).toBe(
      100 + 220 + 140 + 118 + 3 * 12 + 32,
    );
  });

  it("groups issues into collapsible status sections respecting board status order", () => {
    const todo = makeIssue({
      key: "ENG-1",
      status: { id: "s1", name: "To Do", categoryKey: "new", categoryName: "To Do" },
    });
    const inProg = makeIssue({
      key: "ENG-2",
      status: { id: "s2", name: "In Progress", categoryKey: "indeterminate", categoryName: "In Progress" },
    });
    const done = makeIssue({
      key: "ENG-3",
      status: { id: "s3", name: "Done", categoryKey: "done", categoryName: "Done" },
    });
    const sections = groupJiraIssuesByStatus([done, todo, inProg], {
      statusIdsByColumn: [["s1"], ["s2"], ["s3"]],
      columns: [],
    });
    expect(sections.map((s) => s.label)).toEqual(["To Do", "In Progress", "Done"]);
    const reversed = groupJiraIssuesByStatus(
      [done, todo, inProg],
      { statusIdsByColumn: [["s1"], ["s2"], ["s3"]], columns: [] },
      "desc",
    );
    expect(reversed.map((s) => s.label)).toEqual(["Done", "In Progress", "To Do"]);
  });

  it("computes Orca responsive grid styles and priority tones", () => {
    const defaultCols = JIRA_LIST_COLUMNS.filter((c) => c.defaultVisible);
    const style = jiraListGridStyle(defaultCols);
    expect(style["--jira-cols-md"]).toContain("minmax(180px,1fr)");
    expect(style["--jira-cols-md"]).toContain("104px");
    expect(style["--jira-cols-xl"]).toContain("160px");
    expect(jiraPriorityTone("High")).toBe("text-jira-priority-high");
    expect(jiraPriorityTone("Medium")).toBe("text-jira-priority-medium");
    expect(jiraPriorityTone("Low")).toBe("text-jira-priority-low");
    expect(jiraPriorityTone(undefined)).toBe("text-muted-foreground");
  });

  it("returns all active workspaces linked to an issue", () => {
    const issue = makeIssue({ key: "ENG-7" });
    const matches = findIssueWorkspaces(issue, [
      { id: "w1", branch: "feat/eng-7", isArchived: false },
      { id: "w2", branch: "feat/eng-7-old", isArchived: true },
      { id: "w3", linkedItems: [{ identifier: "ENG-7" }], isArchived: false },
    ]);
    expect(matches.map((w) => w.id)).toEqual(["w1", "w3"]);
  });
});
