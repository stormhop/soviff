import { describe, expect, it } from "vitest";
import {
  allScopeDetail,
  commitMetaLine,
  filterCommits,
  formatGitHistoryAge,
  scopeKey,
  uncommittedScopeDetail,
  type GitHistoryItem,
} from "./ChangeScope";

const now = Date.UTC(2026, 11, 4, 12);
const items: GitHistoryItem[] = [
  { id: "0a14ab3f00000000000000000000000000000000", subject: "Initialize Atlas", author: "Alex", timestamp: now - 5 * 3600000 },
  { id: "9f8e7d6c00000000000000000000000000000000", subject: "Fix pagination", author: "Sam", timestamp: now - 2 * 86400000 },
];

describe("change scope", () => {
  it("describes scopes like Orca", () => {
    expect(allScopeDetail(3, 0)).toBe("3 files");
    expect(allScopeDetail(1, 2)).toBe("1 file · 2 commits");
    expect(uncommittedScopeDetail(0)).toBe("None");
    expect(uncommittedScopeDetail(1)).toBe("1 file");
  });

  it("formats commit metadata in English", () => {
    expect(formatGitHistoryAge(items[0].timestamp, now)).toBe("5 hours ago");
    expect(formatGitHistoryAge(items[1].timestamp, now)).toBe("2 days ago");
    expect(commitMetaLine(items[0], now)).toBe("0a14ab3 · Alex · 5 hours ago");
    expect(formatGitHistoryAge(0, now)).toBe("");
  });

  it("filters commits by subject, hash prefix and author", () => {
    expect(filterCommits(items, "pagin").map((i) => i.subject)).toEqual(["Fix pagination"]);
    expect(filterCommits(items, "0a14").map((i) => i.author)).toEqual(["Alex"]);
    expect(filterCommits(items, "SAM").length).toBe(1);
    expect(filterCommits(items, "  ").length).toBe(2);
  });

  it("keys scopes by kind and commit", () => {
    expect(scopeKey({ kind: "all" })).toBe("all");
    expect(scopeKey({ kind: "commit", commit: items[1] })).toBe("commit:" + items[1].id);
  });
});
