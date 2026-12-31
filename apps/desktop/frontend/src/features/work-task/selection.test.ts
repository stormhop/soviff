import { describe, expect, it } from "vitest";
import type { Project, Workspace } from "../../entities/workspace/model/generated-workspace";
import { choiceKey, replaceChoice, repositoryLink, reusableWorktrees, selectableProjects, toggleChoice, type Choice } from "./selection";

const project = (id: string, patch: Partial<Project> = {}) =>
  ({ id, kind: "git", displayName: id, path: "/src/" + id, spaceId: "work", ...patch }) as Project;
const workspace = (id: string, patch: Partial<Workspace> = {}) =>
  ({ id, projectId: "billing", kind: "worktree", branch: id, head: "abc", lastActivityAt: "2026-01-01", ...patch }) as Workspace;

describe("repositoryLink", () => {
  it.each([
    ["git@gitlab.acme.test:pay/billing-api.git", "billing-api"],
    ["https://gitlab.acme.test/pay/billing-api/-/tree/main", "billing-api"],
    ["ssh://git@gitlab.acme.test/pay/orders", "orders"],
  ])("reads the name from %s", (link, name) => expect(repositoryLink(link)?.name).toBe(name));
  it.each(["billing", "pay/billing", "https://gitlab.acme.test", "ext::sh -c id", "--upload-pack=x"])("ignores %s", (text) =>
    expect(repositoryLink(text)).toBeUndefined());
});

describe("choices", () => {
  it("toggles a repository and keeps the chosen worktree", () => {
    let choices: Choice[] = toggleChoice([], { kind: "project", projectId: "billing" });
    choices = toggleChoice(choices, { kind: "nearby", path: "/src/orders", name: "orders" });
    choices = replaceChoice(choices, { kind: "project", projectId: "billing", workspaceId: "old" });
    expect(choices.map(choiceKey)).toEqual(["project:billing", "nearby:/src/orders"]);
    expect(choices[0]).toEqual({ kind: "project", projectId: "billing", workspaceId: "old" });
    expect(toggleChoice(choices, { kind: "project", projectId: "billing" }).map(choiceKey)).toEqual(["nearby:/src/orders"]);
  });
});

it("lists Git projects of the space, groups first", () => {
  const rows = [
    project("gateway"),
    project("billing", { projectGroupId: "pay", projectGroupName: "Payments" }),
    project("notes", { kind: "folder" }),
    project("task", { task: {} }),
    project("home", { spaceId: "personal" }),
    project("orders", { projectGroupId: "pay", projectGroupName: "Payments" }),
  ];
  const names = (query: string, taken: string[] = []) =>
    selectableProjects(rows, "work", query, new Set(taken)).map((group) => [group.name, ...group.projects.map((item) => item.id)]);
  expect(names("")).toEqual([["Payments", "billing", "orders"], ["", "gateway"]]);
  expect(names("payments", ["orders"])).toEqual([["Payments", "billing"]]);
});

it("offers only free worktrees", () => {
  const rows = [
    workspace("free"),
    workspace("newer", { lastActivityAt: "2026-02-01" }),
    workspace("busy", { taskId: "task" }),
    workspace("orphan", { taskId: "gone", lastActivityAt: "2025-01-01" }),
    workspace("main", { isMain: true }),
    workspace("detached", { branch: "" }),
    workspace("other", { projectId: "orders" }),
  ];
  expect(reusableWorktrees("billing", rows, new Set(["task"])).map((row) => row.id)).toEqual(["newer", "free", "orphan"]);
});
