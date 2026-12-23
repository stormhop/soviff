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
  it.each(Object.keys(goldens) as (keyof typeof goldens)[])("matches sidebar-list and stamp-order %s", scenario => {
    const byName = scenario === "scenario-name-order";
    const repo = byName ? "repo:r-eclair" : "p-atlas";
    const source = byName
      ? ["éclair", "Eclair", "eclair", "e\u0301clair", "zebra", "w10", "w2", "W2"].map(name => workspace(name))
      : [
          workspace("feat-c", { parentId: "feat-b", isPinned: true, manualOrder: 3 }),
          workspace("Zeta", { manualOrder: 9 }),
          workspace("feat-b", { parentId: "feat-a" }),
          workspace("atlas", { isMain: true }),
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

describe("open sessions sidebar", () => {
  it("keeps a pinned project visible above its collapsed group without duplicating it", () => {
    const projects = [project, { ...project, id: "b" }, { ...project, id: "c" }].map(p => ({
      ...p, projectGroupId: "team", projectGroupName: "Team",
    }));
    const options = { pinned: new Set(["c"]), permissions: new Map(), branches: true };
    const keys = (collapsed: boolean) => buildSidebarRows(
      projects, [], [], defaultFilters, { "group:team": collapsed }, {}, undefined, options,
    ).map(row => row.key);
    expect(keys(true)).toEqual(["c", "group:team"]);
    expect(keys(false)).toEqual(["c", "group:team", "a", "b"]);
  });

  it("tells group rows from section headers", () => {
    const rows = buildSidebarRows(
      [{ ...project, spaceId: "work", projectGroupId: "team", projectGroupName: "Team" }], [], [], defaultFilters,
      {}, undefined, undefined, { pinned: new Set(), permissions: new Map(), branches: true },
      [{ id: "work", name: "Work", color: "green", icon: "briefcase" }],
    );
    expect(rows.flatMap(row => row.type === "section-header" ? [[row.name, !!row.group]] : []))
      .toEqual([["Work", false], ["Team", true]]);
  });

  it("marks only the rows inside a group", () => {
    const projects = [
      { ...project, projectGroupId: "team", projectGroupName: "Team" },
      { ...project, id: "solo", sortOrder: 9 },
    ];
    const grouped = (sessions?: Parameters<typeof buildSidebarRows>[7]) => buildSidebarRows(
      projects, [workspace("main", { isMain: true }), workspace("solo-main", { projectId: "solo", isMain: true })],
      [], defaultFilters, {}, undefined, undefined, sessions,
    ).filter(row => row.grouped).map(row => row.key);
    expect(grouped()).toEqual(["a", "main"]);
    expect(grouped({ pinned: new Set(), permissions: new Map(), branches: true })).toEqual(["a"]);
    expect(grouped({ pinned: new Set(["a"]), permissions: new Map(), branches: true })).toEqual([]);
  });

  const other = { ...project, id: "b", displayName: "Beacon", sortOrder: 1 };
  const chat = (id: string, workspaceId: string, updatedAt = "1") =>
    ({ id, workspaceId, status: "completed", title: id, provider: "codex", updatedAt }) as Thread;
  const threads = [
    chat("newer", "primary", "9"),
    chat("older", "primary", "8"),
    chat("closed", "primary"),
    { ...chat("archived", "primary"), archived: true },
    { ...chat("retry", "last"), provider: "claude", status: "waiting_approval" },
    chat("fork", "child"),
    chat("pinned", "pin"),
    chat("suspended", "sleep"),
    chat("stale", "archive"),
    chat("moved", "child"),
  ];
  const open = {
    primary: new Set(["older", "newer", "archived", "moved"]),
    last: new Set(["retry"]),
    child: new Set(["fork"]),
    pin: new Set(["pinned"]),
    sleep: new Set(["suspended"]),
    archive: new Set(["stale"]),
  };

  function sessions(filters = {}, collapsed: boolean | "agents" = false, branches = true, pending = false) {
    return buildSidebarRows(
      [project, other],
      [...catalog, workspace("other", { projectId: "b", isMain: true })],
      threads,
      { ...defaultFilters, ...filters },
      { a: collapsed === true, "agents:primary": collapsed === "agents", "children:first": true },
      open,
      undefined,
      { pinned: new Set(["b"]), permissions: pending ? new Map([["other", true]]) : new Map(), branches },
    );
  }
  it("keeps pinned projects first and worktrees flat, showing open sessions and worktrees without chats in their own project", () => {
    const rows = sessions();
    expect(rows.map((r) => r.key)).toEqual([
      "b", "a", "agents:pin", "chat:pinned", "agents:primary", "chat:older", "chat:newer", "agents:first", "agents:child", "chat:fork", "agents:last", "chat:retry", "agents:sleep", "chat:suspended",
    ]);
    expect(rows[1]).toMatchObject({ type: "project", count: 6 });
    expect(rows[4]).toMatchObject({ type: "project-agents", workspace: { id: "primary" } });
    expect(rows[5]).toMatchObject({ branch: "" });
    expect(rows.find(r => r.key === "chat:retry")).toMatchObject({ branch: "needle" });
    expect(sessions({}, false, false).find(r => r.key === "chat:retry")).toMatchObject({ branch: "" });
  });
  it("keeps the workspace emoji on each session without repeating it in the branch fallback", () => {
    const rows = buildSidebarRows(
      [project],
      [workspace("primary", { isMain: true, displayName: "👩‍💻 Atlas" }), workspace("last", { displayName: ":rocket: Retry" })],
      threads, defaultFilters, {}, open, undefined,
      { pinned: new Set(), permissions: new Map(), branches: true },
    );
    expect(rows.filter((row) => row.type === "session")).toMatchObject([
      { key: "chat:older", emoji: "👩‍💻", branch: "" },
      { key: "chat:newer", emoji: "👩‍💻", branch: "" },
      { key: "chat:retry", emoji: "🚀", branch: "Retry" },
    ]);
  });
  it("preserves counts on collapse, includes pending approvals and can hide empty projects", () => {
    const rows = sessions({ onlyOpen: true }, true);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ key: "a", count: 6 });
    expect(sessions({ onlyOpen: true }, true, true, true).map((r) => r.key)).toEqual([
      "b", "permissions:other", "a",
    ]);
    expect(sessions({ hidden: ["sleeping", "primary"] })[1]).toMatchObject({ count: 3 });
  });
  it("folds just the agent list while keeping a lone session visible", () => {
    const rows = sessions({ onlyOpen: true }, "agents");
    expect(rows.map((row) => row.key)).toEqual(["a", "agents:pin", "chat:pinned", "agents:primary", "agents:child", "chat:fork", "agents:last", "chat:retry", "agents:sleep", "chat:suspended"]);
    expect(rows[3]).toMatchObject({
      type: "project-agents",
      workspace: { id: "primary" },
      threads: ["older", "newer"].map((id) => ({ id })),
    });
    expect(sessions({ query: "retry" }, "agents").map((row) => row.key)).toEqual(["a", "agents:last", "chat:retry"]);
    expect(sessions({ sort: "agent" }, "agents").find((row) => row.type === "project-agents" && row.workspace.id === "primary")).toMatchObject({
      type: "project-agents",
      workspace: { id: "primary" },
      threads: sessions({ sort: "agent" }).flatMap((row) => row.type === "session" && row.workspace.id === "primary" ? [row.thread] : []),
    });
  });
  it("searches visible sessions by title, agent, project and branch", () => {
    for (const query of ["retrY", "CLAUDE", "needle"])
      expect(sessions({ query }).map((r) => r.key)).toEqual(["a", "agents:last", "chat:retry"]);
    expect(sessions({ query: "atlas" })[0]).toMatchObject({ count: 6 });
    expect(sessions({ query: "closed" }).map((r) => r.key)).toEqual(["empty"]);
    for (const sort of ["name", "agent", "activity"]) {
      const sorted = sessions({ sort });
      const first = sorted.findIndex(row => row.key === "agents:primary");
      expect(sorted.slice(first + 1, first + 3).map(row => row.key)).toEqual(["chat:newer", "chat:older"]);
    }
  });
  it("groups each workspace card with its own chats", () => {
    const list = [workspace("primary", { isMain: true }), workspace("last", { branch: "feature/retry" })];
    const chats = [chat("a", "last", "4"), chat("b", "last", "3"), chat("c", "primary", "2"), chat("d", "last", "1")];
    const rows = buildSidebarRows(
      [project], list, chats, defaultFilters, {}, { primary: new Set(["c"]), last: new Set(["a", "b", "d"]) }, undefined,
      { pinned: new Set(), permissions: new Map(), branches: true },
    );
    expect(rows.filter((row) => row.type === "project-agents").map((row) => row.workspace?.id)).toEqual(["primary", "last"]);
    expect(rows.filter((row) => row.type === "session").map((row) => row.workspace.id)).toEqual(["primary", "last", "last", "last"]);
  });
});

describe("worktrees without chats", () => {
  const list = [
    workspace("primary", { isMain: true }),
    workspace("shown", { branch: "feature/shown", creationSource: "existing" }),
    workspace("asleep", { isSleeping: true }),
    workspace("worker", { creationSource: "orchestration" }),
    workspace("archived", { isArchived: true }),
  ];
  const build = (filters = {}, collapse = {}) =>
    buildSidebarRows([project], list, [], { ...defaultFilters, ...filters }, collapse, {}, undefined,
      { pinned: new Set(), permissions: new Map(), branches: true }).map((row) => row.key);

  it("keeps added worktrees in the session list but not the main folder or worker worktrees", () => {
    expect(build()).toEqual(["a", "agents:asleep", "agents:shown"]);
  });

  it("respects search, filters and a collapsed project", () => {
    expect(build({ query: "feature/shown" })).toEqual(["a", "agents:shown"]);
    expect(build({ hidden: ["sleeping"] })).toEqual(["a", "agents:shown"]);
    expect(build({}, { a: true })).toEqual(["a"]);
    expect(build({ onlyOpen: true })).toEqual(["empty"]);
  });
});

describe("found worktrees", () => {
  const found = { ...project, foundWorktrees: [{ path: "/w/new" }, { path: "/w/old", hidden: true }] } as Project;
  const sessions = { pinned: new Set<string>(), permissions: new Map(), branches: true };
  const build = (item: Project, filters = {}, collapse = {}, compact = true) =>
    buildSidebarRows([item], [workspace("primary", { isMain: true })], [], { ...defaultFilters, ...filters }, collapse, undefined, undefined, compact ? sessions : undefined);

  it("lists only undecided worktrees right under the project in both views", () => {
    for (const compact of [true, false]) {
      const list = build(found, {}, {}, compact);
      const at = list.findIndex((row) => row.type === "found-worktrees");
      expect(list[at - 1].key).toBe("a");
      expect(list[at]).toMatchObject({ worktrees: [{ path: "/w/new" }] });
    }
  });

  it("stays out of the way of search, collapsed projects and finished decisions", () => {
    const kept = { ...found, foundWorktrees: [{ path: "/w/old", hidden: true }] } as Project;
    for (const list of [build(found, { query: "atlas" }), build(found, {}, { a: true }), build(kept)])
      expect(list.some((row) => row.type === "found-worktrees")).toBe(false);
  });
});

describe("spaces", () => {
  const spaces = ["work", "study", "home"].map((id) => ({ id, name: id, color: "blue", icon: "layers" }));
  const item = (id: string, sortOrder: number, patch: Partial<Project> = {}) =>
    ({ id, displayName: id, addedAt: "", sortOrder, ...patch }) as Project;
  const list = [
    item("loose", 0),
    item("thesis", 1, { spaceId: "study" }),
    item("api", 2, { spaceId: "work", projectGroupId: "g", projectGroupName: "Group" }),
    item("orphan", 3, { spaceId: "deleted" }),
    item("infra", 4, { spaceId: "work" }),
    item("web", 5, { projectGroupId: "g", projectGroupName: "Group" }),
  ];
  const catalog = list.map(({ id }) => workspace(id + "-main", { projectId: id, isMain: true }));
  const build = (collapse = {}, sections = spaces, pinned: string[] = []) =>
    buildSidebarRows(list, catalog, [], defaultFilters, collapse, undefined, undefined,
      { pinned: new Set(pinned), permissions: new Map(), branches: true }, sections).map((row) => row.key);

  it("lists projects under their space and leaves the rest at the end", () => {
    expect(build()).toEqual([
      "space:work", "group:g@work", "api", "infra",
      "space:study", "thesis",
      "space:", "loose", "orphan", "group:g", "web",
    ]);
  });

  it("collapses one space and keeps pinned projects inside theirs", () => {
    expect(build({ "space:work": true }).slice(0, 2)).toEqual(["space:work", "space:study"]);
    expect(build({}, spaces, ["infra"]).slice(0, 4)).toEqual(["space:work", "infra", "group:g@work", "api"]);
  });

  it("keeps the plain list without spaces", () => {
    expect(build({}, [])).toEqual(["loose", "thesis", "group:g@work", "api", "orphan", "infra", "group:g", "web"]);
  });
});
