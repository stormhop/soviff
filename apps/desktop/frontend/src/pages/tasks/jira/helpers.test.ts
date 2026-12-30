import { describe, expect, it } from "vitest";
import {
  allowedValueOptions,
  buildJiraIssuePrompt,
  findIssueWorkspaces,
  formatJiraEstimate,
  formatRelativeDate,
  groupIssuesByLane,
  groupIssuesForBoard,
  countJiraIssues,
  jiraIssueKind,
  jiraIssueRows,
  nestJiraIssues,
  needsTransitionForm,
  groupJiraIssuesByStatus,
  issueMatchesWorkspace,
  JIRA_LIST_COLUMNS,
  jiraListGridStyle,
  jiraListMinWidth,
  jiraPriorityTone,
  jiraStatusTone,
  loadSavedJiraPresets,
  saveSavedJiraPresets,
  sortJiraIssues,
  withStatusTimes,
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

describe("Jira subtask tree", () => {
  const parent = (key: string) => ({ key, title: key });
  const rows = (tree: ReturnType<typeof nestJiraIssues>, toggled = new Map<string, boolean>()) =>
    jiraIssueRows(tree, toggled).map(({ issue, depth, open }) => [issue.key, depth, open]);

  it("nests loaded subtasks and keeps the ones whose parent is not in the list", () => {
    const tree = nestJiraIssues([
      makeIssue({ key: "A-3", parent: parent("A-1") }), makeIssue({ key: "A-1", parent: parent("A-9") }),
      makeIssue({ key: "A-4", parent: parent("A-2") }), makeIssue({ key: "A-9" }),
    ]);
    expect(rows(tree)).toEqual([["A-4", 0, undefined], ["A-9", 0, true], ["A-1", 1, true], ["A-3", 2, undefined]]);
    expect(rows(tree, new Map([["site:A-1", false]]))).toEqual([["A-4", 0, undefined], ["A-9", 0, true], ["A-1", 1, false]]);
    expect(countJiraIssues(tree)).toBe(4);
  });

  it("collapses a parent when only extra subtasks were found and does not count them", () => {
    const tree = nestJiraIssues([makeIssue({ key: "A-1" })], [makeIssue({ key: "A-2", parent: parent("A-1") }), makeIssue({ key: "B-2", parent: parent("B-1") })]);
    expect(rows(tree)).toEqual([["A-1", 0, false]]);
    expect(rows(tree, new Map([["site:A-1", true]]))).toEqual([["A-1", 0, true], ["A-2", 1, undefined]]);
    expect(countJiraIssues(tree)).toBe(1);
  });

  it("does not mix sites or lose issues that point at each other", () => {
    const tree = nestJiraIssues([
      makeIssue({ key: "A-1", siteId: "one" }), makeIssue({ key: "A-2", siteId: "two", parent: parent("A-1") }),
      makeIssue({ key: "C-1", parent: parent("C-2") }), makeIssue({ key: "C-2", parent: parent("C-1") }),
    ]);
    expect(rows(tree).map(([key]) => key)).toEqual(["A-1", "A-2", "C-1", "C-2"]);
  });
});

describe("Jira helpers", () => {
  it("formats estimates cleanly", () => {
    expect(formatJiraEstimate(undefined)).toBe("—");
    expect(formatJiraEstimate(0)).toBe("0m");
    expect(formatJiraEstimate(1800)).toBe("30m");
    expect(formatJiraEstimate(3600)).toBe("1h");
    expect(formatJiraEstimate(5400)).toBe("1h 30m");
  });

  it("uses the latest known status date", () => {
    const since = (statusSince: string | undefined, at: string) =>
      withStatusTimes([makeIssue({ key: "ENG-1", statusSince })], { "ENG-1": at })[0].statusSince;
    expect(since(undefined, "2026-12-03T00:00:00Z")).toBe("2026-12-03T00:00:00Z");
    expect(since("2026-12-01T00:00:00.000+0300", "2026-12-03T00:00:00Z")).toBe("2026-12-03T00:00:00Z");
    expect(since("2026-12-05T00:00:00Z", "2026-12-03T00:00:00Z")).toBe("2026-12-05T00:00:00Z");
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

  it("builds a prompt from an issue", () => {
    const issue = makeIssue({ key: "ENG-42", title: "Fix login: SSO redirect loop!", description: "  Steps  " });
    expect(buildJiraIssuePrompt(issue)).toBe(
      "Complete Jira issue ENG-42: Fix login: SSO redirect loop!\n\nhttps://acme.atlassian.net/browse/ENG-42\n\nSteps",
    );
    expect(buildJiraIssuePrompt({ ...issue, description: "" })).toBe(
      "Complete Jira issue ENG-42: Fix login: SSO redirect loop!\n\nhttps://acme.atlassian.net/browse/ENG-42",
    );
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

  it("computes responsive grid styles and priority tones", () => {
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
      { id: "w4", branch: "11.1/ENG-71", isArchived: false },
      { id: "w5", branch: "feat/MYENG-7", isArchived: false },
      { id: "w6", branch: "feat/ENG-7_fix", isArchived: false },
      { id: "w3", linkedItems: [{ identifier: "ENG-7" }], isArchived: false },
    ]);
    expect(matches.map((w) => w.id)).toEqual(["w1", "w6", "w3"]);
  });
});

describe("Jira board lanes", () => {
  const issues = [
    makeIssue({ key: "OPS-1", project: { id: "2", key: "OPS", name: "Operations" } }),
    makeIssue({ key: "APP-1", project: { id: "1", key: "APP", name: "Atlas" }, epic: { key: "APP-9", title: "Refactoring" } }),
    makeIssue({ key: "APP-2", project: { id: "1", key: "APP", name: "Atlas" } }),
  ];
  const names = (strategy: string, lanes = [] as { id: string; name: string; jql: string }[], byKey = {}) =>
    groupIssuesByLane(issues, { laneStrategy: strategy, lanes }, byKey).map((lane) => [lane.name, lane.issues.map((i) => i.key)]);

  it("follows the swimlanes configured on the board", () => {
    expect(names("project")).toEqual([["Operations", ["OPS-1"]], ["Atlas", ["APP-1", "APP-2"]]]);
    expect(names("epic")).toEqual([["Refactoring", ["APP-1"]], ["", ["OPS-1", "APP-2"]]]);
    expect(names("none")).toEqual([["", ["OPS-1", "APP-1", "APP-2"]]]);
    const lanes = [{ id: "1", name: "Urgent", jql: "x" }, { id: "2", name: "Empty", jql: "y" }, { id: "3", name: "Other", jql: "" }];
    expect(names("custom", lanes, { "APP-2": "1", "APP-1": "3", "OPS-1": "3" })).toEqual([["Urgent", ["APP-2"]], ["Other", ["OPS-1", "APP-1"]]]);
  });

  it("recognises issue types in English and Russian", () => {
    expect(["Bug", "Ошибка", "История", "Задача", "Epic", "Запрос"].map((name) => jiraIssueKind(name))).toEqual(["bug", "bug", "story", "task", "epic", "question"]);
    expect(jiraIssueKind("Task", true)).toBe("subtask");
  });

  it("asks for details only when a transition needs them", () => {
    const to = { id: "3", name: "Done", categoryKey: "done", categoryName: "Done" };
    const field = (key: string, required: boolean) => ({ key, name: key, required });
    expect(needsTransitionForm({ id: "1", name: "Done", to })).toBe(false);
    expect(needsTransitionForm({ id: "1", name: "Done", to, fields: [field("comment", false)] })).toBe(false);
    expect(needsTransitionForm({ id: "1", name: "Done", to, fields: [field("resolution", false)] })).toBe(true);
    expect(needsTransitionForm({ id: "1", name: "Done", to, fields: [field("cause", true)] })).toBe(true);
  });
});
