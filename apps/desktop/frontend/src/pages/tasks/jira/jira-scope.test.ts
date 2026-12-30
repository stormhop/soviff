import { expect, it } from "vitest";
import { creatableChoices, matchProjects, startingProject } from "./jira-scope";
import type { JiraProject } from "./types";

const project = (key: string, name: string): JiraProject => ({ id: key, key, name });
const projects = [project("SOGL", "Approvals app"), project("APP", "Atlas"), project("OPS", "Operations")];
const keys = (rows: readonly JiraProject[]) => rows.map((row) => row.key);

it("finds projects by key before name", () => {
  expect(keys(matchProjects(projects, "app"))).toEqual(["APP", "SOGL"]);
  expect(keys(matchProjects(projects, ""))).toEqual(["SOGL", "APP", "OPS"]);
});

it("offers projects without the create permission only to a search", () => {
  const list = creatableChoices(projects, ["APP", "OPS"], "");
  expect([keys(list.open), keys(list.denied)]).toEqual([["APP", "OPS"], []]);
  const search = creatableChoices(projects, ["APP", "OPS"], "app");
  expect([keys(search.open), keys(search.denied)]).toEqual([["APP"], ["SOGL"]]);
  expect(keys(creatableChoices(projects, undefined, "").open)).toHaveLength(3);
  expect(keys(creatableChoices(projects, [], "").denied)).toHaveLength(3);
});

it("starts in a project where the user can create issues", () => {
  expect(startingProject(projects, ["APP", "OPS"], ["SOGL", "OPS"])?.key).toBe("OPS");
  expect(startingProject(projects, ["APP"], ["SOGL"])?.key).toBe("APP");
  expect(startingProject(projects, undefined, ["", "OPS"])?.key).toBe("OPS");
  expect(startingProject([], undefined, [])).toBeNull();
});
