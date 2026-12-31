import { beforeEach, expect, it, vi } from "vitest";
import type { Workspace } from "../../entities/workspace/model/generated-workspace";
import { planPublish, publishable, publishRepository } from "./publish";

const calls: [string, Record<string, unknown>][] = [];
let state: Record<string, unknown>;
vi.mock("../../shared/api/client", () => ({
  api: (route: string, data: Record<string, unknown>) => {
    calls.push([route, data]);
    if (route === "git/state") return Promise.resolve(state);
    if (route === "git/history") return Promise.resolve({ ahead: 2 });
    if (route === "git/stage-all") state = { ...state, staged: [{ path: "a" }], unstaged: [], indexTree: "staged" };
    if (route === "git/commit") return Promise.resolve({ head: "new" });
    return Promise.resolve({});
  },
}));

const workspace = { id: "w", path: "/w", baseRef: "origin/18.0.x/release" } as Workspace;

beforeEach(() => {
  calls.length = 0;
  state = {
    branch: "18.0.x/EFA-1", head: "old", indexTree: "clean", staged: [], unstaged: [{ path: "a" }], remotes: ["origin"],
    remoteURLs: { origin: ["git@acme.test:a.git"] }, preferredRemote: "origin", upstreamRemote: "", upstreamBranch: "",
  };
});

it("commits everything and publishes a new branch", async () => {
  const plan = await planPublish(workspace);
  expect(plan).toMatchObject({ files: 1, commits: 2 });
  calls.length = 0;
  await publishRepository(workspace, plan, "EFA-1 fix");
  expect(calls.map(([route]) => route)).toEqual(["git/stage-all", "git/state", "git/commit", "git/push"]);
  expect(calls[2][1]).toMatchObject({ message: "EFA-1 fix", expectedIndex: "staged" });
  expect(calls[3][1]).toMatchObject({ expectedHead: "new", remote: "origin", destination: "18.0.x/EFA-1" });
});

it("only pushes when everything is committed", async () => {
  state = { ...state, unstaged: [], upstreamRemote: "origin", upstreamBranch: "other", ahead: 1, behind: 0 };
  const plan = await planPublish(workspace);
  calls.length = 0;
  await publishRepository(workspace, plan, "");
  expect(calls.map(([route]) => route)).toEqual(["git/push"]);
  expect(calls[0][1]).toMatchObject({ destination: "other" });
});

it("explains why a repository cannot be pushed", async () => {
  state = { ...state, upstreamRemote: "origin", upstreamBranch: "x", ahead: 1, behind: 1 };
  expect((await planPublish(workspace)).reason).toMatch(/new commits/);
  state = { ...state, behind: 0, remoteURLs: {} };
  expect((await planPublish(workspace)).reason).toMatch(/no server/);
  state = { ...state, remoteURLs: { origin: ["x"] }, conflictFiles: { a: {} } };
  expect(publishable(await planPublish(workspace))).toBe(false);
  state = { ...state, conflictFiles: {}, unstaged: [], ahead: 0 };
  expect(publishable(await planPublish(workspace))).toBe(false);
});
