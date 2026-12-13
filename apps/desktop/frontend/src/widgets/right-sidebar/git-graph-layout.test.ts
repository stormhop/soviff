import { describe, expect, it } from "vitest";
import { buildGitGraphRows, type GitGraphCommit } from "./git-graph-layout";

function commit(
  id: string,
  parentIds: string[],
  refs?: GitGraphCommit["refs"],
): GitGraphCommit {
  return {
    id,
    parentIds,
    subject: "Commit " + id,
    message: "Commit " + id,
    author: "Dev",
    authorEmail: "dev@example.test",
    timestamp: 1_700_000_000_000,
    refs,
  };
}

describe("buildGitGraphRows", () => {
  it("tracks linear history on a single lane with HEAD marker", () => {
    const commits = [
      commit("c3", ["c2"], [{ id: "refs/heads/main", name: "main", kind: "head" }]),
      commit("c2", ["c1"]),
      commit("c1", []),
    ];
    const { rows, maxLanes } = buildGitGraphRows(commits, "c3");
    expect(maxLanes).toBe(1);
    expect(rows.map((r) => r.kind)).toEqual(["HEAD", "node", "node"]);
    expect(rows.map((r) => r.circleIndex)).toEqual([0, 0, 0]);
    expect(rows[0].circleColor).toBe("git-graph-ref");
    expect(rows[2].outputSwimlanes).toEqual([]);
  });

  it("keeps sparse search results visible without losing the real parents", () => {
    const matches = Array.from({ length: 300 }, (_, i) => commit(String(i), ["missing-" + i]));
    const { rows, maxLanes } = buildGitGraphRows(matches, "0", true);
    expect(maxLanes).toBe(1);
    expect(rows[299].visibleParents).toEqual([]);
    expect(rows[299].commit.parentIds).toEqual(["missing-299"]);
  });

  it("opens and merges side lanes for merge commits", () => {
    const commits = [
      commit("m1", ["a1", "b1"], [{ id: "refs/heads/main", name: "main", kind: "head" }]),
      commit("b1", ["base"]),
      commit("a1", ["base"]),
      commit("base", []),
    ];
    const { rows, maxLanes } = buildGitGraphRows(commits, "m1");
    expect(maxLanes).toBe(2);
    expect(rows[0].outputSwimlanes.map((n) => n.id)).toEqual(["a1", "b1"]);
    expect(rows[1].circleIndex).toBe(1);
    expect(rows[2].circleIndex).toBe(0);
    expect(rows[3].circleIndex).toBe(0);
    expect(rows[3].outputSwimlanes).toEqual([]);
  });
});
