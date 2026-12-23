import { describe, expect, it } from "vitest";
import { matchSkills, visibleSources, type Skill, type SkillSource } from "./skills";

function skill(name: string, values: Partial<Skill> = {}): Skill {
  return { path: "/" + name, name, description: "", kind: "home", agents: ["codex"], sources: [], locations: [], managed: false, ...values };
}

describe("skills", () => {
  const skills = [
    skill("review", { description: "Check Go code" }),
    skill("deploy", { kind: "project", projectId: "p", project: "Atlas", agents: ["claude"] }),
    skill("chart", { kind: "plugin", plugin: "visualize" }),
  ];
  const find = (filter: Partial<Parameters<typeof matchSkills>[1]>) =>
    matchSkills(skills, { agent: "", project: "", search: "", ...filter }).map(({ name }) => name);

  it("searches names, descriptions, projects and plugins", () => {
    expect(find({ search: "code REVIEW" })).toEqual(["review"]);
    expect(find({ search: "atlas" })).toEqual(["deploy"]);
    expect(find({ search: "visualize" })).toEqual(["chart"]);
    expect(find({ search: "missing" })).toEqual([]);
  });

  it("filters by agent and project", () => {
    expect(find({ agent: "codex" })).toEqual(["review", "chart"]);
    expect(find({ project: "p" })).toEqual(["deploy"]);
  });

  it("hides missing project folders but keeps home folders", () => {
    const source = (id: string, kind: SkillSource["kind"], exists: boolean) => ({ id, kind, exists }) as SkillSource;
    expect(visibleSources([
      source("home", "home", false), source("empty", "project", false), source("project", "project", true),
    ]).map(({ id }) => id)).toEqual(["home", "project"]);
  });
});
