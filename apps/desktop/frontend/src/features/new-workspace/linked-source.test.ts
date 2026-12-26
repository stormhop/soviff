import { describe, expect, it } from "vitest";
import { comparisonRef, linkedSource, mergeWorkspaceBranch } from "./linked-source";

describe("Smart source", () => {
  it.each([
    ["https://github.com/acme/demo/pull/42", "#42"],
    ["https://gitlab.example/acme/group/demo/-/merge_requests/6", "!6"],
    ["https://work.atlassian.net/browse/APP-12", "APP-12"],
  ])("recognizes %s", (url, id) => expect(linkedSource(url)).toBe(id));
  it.each([
    "fix selection",
    "http://example.test",
    "https://example.test/issues/17",
  ])("retains %s as a name", (value) =>
    expect(linkedSource(value)).toBeUndefined(),
  );
});

describe("GitLab merge request worktrees", () => {
  it("uses the source branch locally and isolates fork branches with the same name", () => {
    const mr = { number: 42, branch: "Release/ABC-123" };
    expect(mergeWorkspaceBranch(mr)).toBe("Release/ABC-123");
    expect(mergeWorkspaceBranch({ ...mr, fork: true })).toBe("mr/42");
  });

  it("prefers origin, accepts an exact local ref and rejects partial names", () => {
    const refs = ["release", "origin/release", "other/Release", "stable"];
    expect(comparisonRef(refs, "release")).toBe("origin/release");
    expect(comparisonRef(refs, "stable")).toBe("stable");
    expect(comparisonRef(refs, "Release")).toBe("");
    expect(comparisonRef(refs, "rele")).toBe("");
    expect(comparisonRef(refs)).toBe("");
  });
});
