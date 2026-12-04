import { describe, expect, it } from "vitest";
import { managedThreadBranchLabel } from "./branch-label";

describe("managed thread branch label", () => {
  const threadId = "e388087c6746013364087c9897e5a1c7";

  it("shows a managed slug without its prefix and thread ID suffix", () => {
    expect(managedThreadBranchLabel("hunklo/limit-failed-topups-e388", threadId)).toBe("limit-failed-topups");
  });

  it("handles longer collision suffixes and existing task branches", () => {
    expect(managedThreadBranchLabel("hunklo/limit-failed-topups-e388087c", threadId)).toBe("limit-failed-topups");
    expect(managedThreadBranchLabel("hunklo/task-e388087c6746", threadId)).toBe("task");
  });

  it("preserves branches that do not match this thread ID", () => {
    expect(managedThreadBranchLabel("hunklo/limit-failed-topups-e389", threadId)).toBe("hunklo/limit-failed-topups-e389");
    expect(managedThreadBranchLabel("feature/limit-failed-topups-e388", threadId)).toBe("feature/limit-failed-topups-e388");
    expect(managedThreadBranchLabel("hunklo/limit-failed-topups", threadId)).toBe("hunklo/limit-failed-topups");
    expect(managedThreadBranchLabel("hunklo/limit-failed-topups-e388", undefined)).toBe("hunklo/limit-failed-topups-e388");
  });
});
