import { describe, expect, it } from "vitest";
import {
  allowedValueOptions,
  formatJiraEstimate,
  groupIssuesForBoard,
  jiraStatusTone,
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
    expect(jiraStatusTone({ id: "1", name: "Done", categoryKey: "done", categoryName: "Done" }).dot).toContain("emerald");
    expect(jiraStatusTone({ id: "2", name: "In Progress", categoryKey: "indeterminate", categoryName: "In Progress" }).dot).toContain("blue");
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
