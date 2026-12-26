import { describe, expect, it } from "vitest";
import {
  ciGroup,
  defaultMergeQuery,
  emptyFilters,
  forRole,
  matchesPage,
  parseSearches,
  roleAfterEdit,
  serverFilter,
} from "./filters";

describe("GitLab merge request filters", () => {
  it("sends explicit state, role attributes, order, and draft without leaking client filters", () => {
    expect(serverFilter("opened", emptyFilters, "recent")).toEqual({
      state: "opened",
      orderBy: "updated_at",
      sort: "desc",
    });
    expect(
      serverFilter(
        "merged",
        {
          ...emptyFilters,
          author: " alex ",
          assignee: " ",
          targetBranch: "release/18.0",
          labels: "api, review",
          draft: "no",
          openThreads: true,
          ci: "failed",
        },
        "title",
      ),
    ).toEqual({
      state: "merged",
      author: "alex",
      labels: "api, review",
      targetBranch: "release/18.0",
      draft: false,
      orderBy: "title",
      sort: "asc",
    });
    expect(serverFilter("closed", { ...emptyFilters, draft: "yes" }, "created")).toMatchObject({
      draft: true,
      orderBy: "created_at",
    });
    expect(serverFilter("all", emptyFilters, "oldest")).toEqual({ state: "all", orderBy: "updated_at", sort: "asc" });
  });

  it("keeps compatible filters while avoiding contradictory roles", () => {
    const people = { ...emptyFilters, author: "a", assignee: "b", reviewer: "c" };
    expect(forRole("assigned", people)).toEqual({ ...people, assignee: "" });
    expect(forRole("review", people)).toEqual({ ...people, reviewer: "" });
    expect(forRole("author", people)).toEqual({ ...people, author: "" });
    expect(roleAfterEdit("review", people)).toBe("all");
    expect(roleAfterEdit("author", { ...emptyFilters, reviewer: "c" })).toBe("author");
    expect(roleAfterEdit("assigned", { ...emptyFilters, assignee: "  " })).toBe("assigned");
  });

  it("removes the default personal queue when searching for other people", () => {
    for (const field of ["author", "assignee", "reviewer"]) {
      expect(roleAfterEdit("assigned", { ...emptyFilters, [field]: "lobanov" }, false)).toBe("all");
    }
    expect(roleAfterEdit("assigned", { ...emptyFilters, labels: "api" }, false)).toBe("assigned");
    expect(roleAfterEdit("assigned", { ...emptyFilters, author: "lobanov" }, true)).toBe("assigned");
    expect(roleAfterEdit("assigned", { ...emptyFilters, assignee: "lobanov" }, true)).toBe("all");
  });

  it("restores only well-formed saved searches", () => {
    const entry = { name: "To review", text: "api", options: defaultMergeQuery };
    expect(parseSearches(null)).toEqual([]);
    expect(parseSearches("{")).toEqual([]);
    expect(
      parseSearches(
        JSON.stringify([
          entry,
          null,
          {},
          { ...entry, name: "" },
          { ...entry, options: { ...defaultMergeQuery, role: "unknown" } },
          { ...entry, options: { ...defaultMergeQuery, filters: { ...emptyFilters, ci: "broken" } } },
          { ...entry, options: { ...defaultMergeQuery, filters: { ...emptyFilters, openThreads: 1 } } },
        ]),
      ),
    ).toEqual([entry]);
  });

  it("filters CI and review threads separately from server results", () => {
    expect(ciGroup("CANCELED")).toBe("failed");
    expect(ciGroup("waiting_for_resource")).toBe("running");
    expect(ciGroup("skipped")).not.toBe("passed");
    expect(ciGroup("SUCCESS")).toBe("passed");
    const filters = { ci: "failed", openThreads: true } as const;
    expect(matchesPage({ checks: "FAILED", openThreads: 2 }, filters)).toBe(true);
    expect(matchesPage({ checks: "failed" }, filters)).toBe(false);
    expect(matchesPage({ checks: "passed", openThreads: 2 }, filters)).toBe(false);
    expect(matchesPage({}, { ci: "none", openThreads: false })).toBe(true);
  });
});
