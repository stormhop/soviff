import { describe, it, expect } from "vitest";
import { buildSidebarRows, defaultFilters, selectRange } from "./sidebar-rows";
import goldens from "./sidebar-list.goldens.json";
import { agentState } from "../../../shared/ui/agent-state-dot";
import type { Project, Workspace } from "../../../entities/workspace/model/generated-workspace";
import type { Thread } from "../../../entities/session/model/types";
const project = { id: "a", displayName: "Atlas", addedAt: "", sortOrder: 0 } as Project;
function workspace(id: string, patch: Partial<Workspace> = {}) {
  return {
    id,
    displayName: id,
    projectId: "a",
    lastActivityAt: "2026",
    status: "idle",
    ...patch,
  } as Workspace;
}
const catalog = [
  workspace("child", { parentId: "first" }),
  workspace("primary", { isMain: true }),
  workspace("first", { manualOrder: 0 }),
  workspace("last", { branch: "needle" }),
  workspace("pin", { isPinned: true }),
  workspace("sleep", { isSleeping: true }),
  workspace("archive", { isArchived: true }),
];
function rows(filters = {}, collapse = {}) {
  return buildSidebarRows(
    [project],
    catalog,
    [{ id: "thread", workspaceId: "first", status: "completed" } as Thread],
    { ...defaultFilters, ...filters },
    collapse,
  ).flatMap(row => row.type === "workspace" ? [row.key, ...row.threads.map(thread => "chat:" + thread.id)] : [row.key]);
}
describe("sidebar rows", () => {
  it("groups awake unpinned workspaces without duplicating pinned or sleeping ones", () => {
    const fixtures = [
      workspace("working", { workspaceStatus: "in-progress" }),
      workspace("child", { parentId: "working", workspaceStatus: "in-progress" }),
      workspace("default"),
      workspace("pinned", { isPinned: true, workspaceStatus: "in-progress" }),
      workspace("sleeping", { isSleeping: true, workspaceStatus: "in-progress" }),
    ];
    const grouped = buildSidebarRows([project], fixtures, [], { ...defaultFilters, group: "status" }, {});
    expect(grouped.filter((row) => row.type === "section-header").map((row) => row.key)).toEqual([
      "pinned", "projects", "status:in-progress", "sleeping",
    ]);
    expect(grouped.find((row) => row.type === "workspace" && row.key === "child")).toMatchObject({ depth: 1 });
    expect(grouped.filter((row) => row.type === "workspace").map((row) => row.key).sort()).toEqual([
      "child", "default", "pinned", "working",
    ]);
  });
  it("places primary, manual order, children and chats in visible order", () =>
    expect(rows()).toEqual([
      "pinned",
      "pin",
      "projects",
      "a",
      "primary",
      "first",
      "chat:thread",
      "child",
      "last",
      "sleeping",
    ]));
  it("folds projects and wakes the sleeping section independently", () =>
    expect(rows({}, { a: true, sleeping: false })).toEqual([
      "pinned",
      "pin",
      "projects",
      "a",
      "sleeping",
      "sleep",
    ]));
  it("lists only chats that have an open tab in their workspace", () => {
    const threads = [
      { id: "open", workspaceId: "first", status: "completed", updatedAt: "2" } as Thread,
      { id: "closed", workspaceId: "first", status: "completed", updatedAt: "1" } as Thread,
    ];
    const chats = (open?: Record<string, ReadonlySet<string>>) =>
      buildSidebarRows([project], catalog, threads, defaultFilters, {}, open).flatMap((row) =>
        row.type === "workspace" ? row.threads.map((thread) => thread.id) : [],
      );
    expect(chats({ first: new Set(["open"]) })).toEqual(["open"]);
    expect(chats({})).toEqual([]);
  });
  it("filters by project, branch and visibility", () => {
    expect(rows({ query: "ATLAS" })).toEqual(rows());
    expect(rows({ query: "needle" })).toEqual(["projects", "a", "last"]);
    expect(rows({ hidden: ["primary", "sleeping"] })).not.toContain("sleeping");
    expect(rows({ hiddenProjects: ["a"] })).toEqual(["projects", "empty"]);
    expect(rows({}, { "children:first": true })).not.toContain("child");
  });
  it("keeps imported projects together under a collapsible group", () => {
    const grouped = {...project,projectGroupId:"team",projectGroupName:"Team"};
    const projects = [grouped,{...project,id:"solo"},{...grouped,id:"b"}];
    const rows = (collapsed:boolean) => buildSidebarRows(projects,[],[],defaultFilters,{"group:team":collapsed}).map(r=>r.key);
    expect(rows(false)).toEqual(["projects","group:team","a","b","solo","empty"]);
    expect(rows(true)).toEqual(["projects","group:team","solo","empty"]);
  });
  it.each(Object.keys(goldens) as (keyof typeof goldens)[])("matches Orca sidebar-list and stamp-order %s", scenario => {
    const byName = scenario === "scenario-name-order";
    const repo = byName ? "repo:r-eclair" : "p-orca";
    const source = byName
      ? ["éclair", "Eclair", "eclair", "e\u0301clair", "zebra", "w10", "w2", "W2"].map(name => workspace(name))
      : [
          workspace("feat-c", { parentId: "feat-b", isPinned: true, manualOrder: 3 }),
          workspace("Zeta", { manualOrder: 9 }),
          workspace("feat-b", { parentId: "feat-a" }),
          workspace("orca", { isMain: true }),
          workspace("feat-a", { isPinned: true }),
          workspace("archived", { isArchived: true }),
        ];
    const sleeping = scenario === "scenario-hide-sleeping";
    const catalog = source.map(w => ({ ...w, isSleeping: sleeping && w.id !== "feat-a" }));
    const rows = buildSidebarRows([project, { ...project, id: "other" }],
      [...catalog, ...(scenario === "scenario-repo-filter" ? [workspace("hidden", { projectId: "other" })] : [])], [], {
        ...defaultFilters, sort: byName ? "name" : "manual", hiddenProjects: scenario === "scenario-repo-filter" ? ["other"] : [],
        hidden: sleeping ? ["sleeping"] : scenario === "scenario-hide-default-branch" ? ["primary"] : [],
      }, {});
    let placement = "";
    const items = rows.flatMap(row => {
      if (row.type === "section-header") placement = row.key;
      if (row.type === "project") placement = "project:" + repo;
      return row.type === "workspace" ? [placement + " " + row.key + " " + row.depth] : [];
    });
    expect(items).toEqual(goldens[scenario]);
  });
  it.each([
    { ranked: ["Zeta", "feat-a"], expected: ["Zeta", "feat-a", "feat-b", "feat-c"] },
    { ranked: ["feat-a"], expected: ["feat-a", "feat-b", "feat-c", "Zeta"] },
    { ranked: [], expected: ["feat-a", "feat-b", "feat-c", "Zeta"] },
  ])("matches unranked-rows-last with $ranked", ({ ranked, expected }) => {
    const list = ["Zeta", "feat-c", "feat-b", "feat-a"].map((id, i) => workspace(id, {
      manualOrder: ranked.includes(id) ? ranked.indexOf(id) : undefined,
      lastActivityAt: String(i),
    }));
    expect(buildSidebarRows([project], list, [], defaultFilters, {})
      .filter(row => row.type === "workspace").map(row => row.key)).toEqual(expected);
  });
  it("folds a pinned family without duplicating children or counting sleeping siblings", () => {
    const list = [workspace("parent", { isPinned: true }), workspace("child", { parentId: "parent" }),
      workspace("sleep", { isSleeping: true, parentId: "parent" })];
    const rows = buildSidebarRows([project], list, [], defaultFilters, { "children:parent": true, sleeping: false });
    expect(rows.map(row => row.key)).toEqual(["pinned", "parent", "projects", "a", "sleeping", "sleep"]);
    expect(rows.find(row => row.key === "parent")).toMatchObject({ childCount: 1 });
    expect(rows.find(row => row.key === "a")).toMatchObject({ count: 0 });
  });
  it("selects visible ranges in both directions", () =>
    expect(selectRange(["pin", "primary", "first", "child"], "child", "primary")).toEqual([
      "primary",
      "first",
      "child",
    ]));
  it("renders the server aggregate and thread states consistently", () => {
    expect(["needs", "waiting_approval", "failed", "starting", "completed", "idle"].map(agentState)).toEqual([
      "needs",
      "needs",
      "failed",
      "working",
      "done",
      "idle",
    ]);
  });
});
