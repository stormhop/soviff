import { expect, it } from "vitest";
import { fileSize, mergeBlock, shownReactions } from "./merge-card";

const merge = (status: string, checks: [string, string][] = []) => ({
  status, allowed: true, autoMerge: false, checks: checks.map(([id, status]) => ({ id, status })),
});

it("explains why a merge request cannot be merged", () => {
  expect(mergeBlock(merge("mergeable"))).toEqual({ state: "ready", reasons: [] });
  expect(mergeBlock(merge("not_approved", [["not_approved", "failed"], ["conflict", "failed"], ["ci_must_pass", "success"]]))).toEqual({
    state: "blocked", reasons: ["Required approvals are missing", "Merge conflicts must be resolved"],
  });
  expect(mergeBlock(merge("draft_status")).reasons).toEqual(["The merge request is a draft"]);
  expect(mergeBlock(merge("policies_denied", [["security_policy_violations", "failed"], ["policies_denied", "failed"]])).reasons).toHaveLength(1);
  expect(mergeBlock(merge("checking")).state).toBe("checking");
  expect(mergeBlock(merge("brand_new_rule")).reasons).toEqual(["brand new rule"]);
  expect(mergeBlock(merge("")).state).toBe("ready");
});

it("always shows likes and dislikes first", () => {
  const list = [{ name: "tada", users: ["a"], mine: false }, { name: "thumbsdown", users: ["b"], mine: true }];
  expect(shownReactions(list).map(({ name, users }) => [name, users.length])).toEqual([["thumbsup", 0], ["thumbsdown", 1], ["tada", 1]]);
});

it("formats artifact sizes", () => {
  expect([500, 2048, 3400000, 52428800].map(fileSize)).toEqual(["500 B", "2.0 KB", "3.2 MB", "50 MB"]);
});
