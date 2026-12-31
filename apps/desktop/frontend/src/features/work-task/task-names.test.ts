// @vitest-environment jsdom
import { beforeEach, expect, it } from "vitest";
import type { Choice } from "./selection";
import { canNameTask, emptyNames, knownMembers, memberRequest, rememberBases, rememberedBases, restoreBases, sharedBranches } from "./task-names";

const release = "18.0.x/release";
const billing: Choice = { kind: "project", projectId: "billing" };
const orders: Choice = { kind: "project", projectId: "orders" };
const remote: Choice = { kind: "remote", url: "git@acme.test:pay/sdk.git", name: "sdk" };

beforeEach(() => localStorage.clear());

it("sends the shared base with changes of single repositories", () => {
  const names = { ...emptyNames, base: release, bases: { "project:orders": "" }, branches: { "project:orders": " fix/one " } };
  expect(knownMembers([billing, orders, remote], names)).toEqual([
    { projectId: "billing", baseRef: release },
    { projectId: "orders", branchName: "fix/one" },
  ]);
  expect(memberRequest(remote, names)).toEqual({ baseRef: release });
  expect(memberRequest({ ...billing, workspaceId: "old" }, names)).toEqual({ workspaceId: "old" });
});

it("can create a task from a branch, a name or a message", () => {
  expect(canNameTask(emptyNames, " ")).toBe(false);
  expect(canNameTask({ ...emptyNames, branch: "18.0.x/" }, "")).toBe(false);
  expect(canNameTask({ ...emptyNames, branch: "18.0.x/EFA-1" }, "")).toBe(true);
  expect(canNameTask({ ...emptyNames, name: "Refunds" }, "")).toBe(true);
  expect(canNameTask(emptyNames, "Fix it")).toBe(true);
});

it("puts branches found in every repository first", () => {
  expect(sharedBranches([["main", release], [release, "dev"]])).toEqual([
    { name: release, count: 2 },
    { name: "main", count: 1 },
    { name: "dev", count: 1 },
  ]);
});

it("restores the last base only while the branch exists", () => {
  rememberBases([{ projectId: "billing", baseRef: release }, { projectId: "orders", baseRef: "gone" }]);
  const lists = { billing: ["main", release], orders: ["main"] };
  const restored = restoreBases(emptyNames, [billing, orders], lists);
  expect(restored.bases).toEqual({ "project:billing": release });
  expect(restoreBases(restored, [billing, orders], lists)).toBe(restored);
  const chosen = { ...emptyNames, base: "" };
  expect(restoreBases(chosen, [billing], lists)).toBe(chosen);
  rememberBases([{ projectId: "billing" }]);
  expect(rememberedBases()).toEqual({ orders: "gone" });
});
