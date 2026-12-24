import { describe, expect, it } from "vitest";
import { jiraChatContext } from "./chat-context";
import type { JiraIssue } from "./types";

const issue = {
  id: "1", key: "APP-1", title: "Search", url: "https://jira.test/browse/APP-1", description: "Описание",
  project: { id: "1", key: "APP", name: "App" }, issueType: { id: "1", name: "Story" },
  status: { id: "1", name: "To do", categoryKey: "new", categoryName: "New" }, labels: ["ui"],
  epic: { key: "APP-9", title: "Refactoring" }, updatedAt: "", createdAt: "",
} as JiraIssue;
const comment = (body: string) => ({ id: body, body, createdAt: "2026-12-20T10:00:00Z", user: { accountId: "a", displayName: "Sam" } });

describe("Jira chat context", () => {
  it("includes only the chosen parts", () => {
    expect(jiraChatContext(issue, [comment("note")], new Set())).toBe("# APP-1: Search\nhttps://jira.test/browse/APP-1");
    const full = jiraChatContext(issue, [comment("note")], new Set(["description", "comments", "fields", "epic"]));
    for (const part of ["Описание", "note", "Labels: ui", "Epic: APP-9 Refactoring"]) expect(full).toContain(part);
  });

  it("fits the message limit and keeps the newest comments", () => {
    const text = jiraChatContext({ ...issue, description: "я".repeat(50_000) }, [comment("old " + "x".repeat(9000)), comment("newest")], new Set(["description", "comments"]), 10_000);
    expect(new TextEncoder().encode(text).length).toBeLessThanOrEqual(10_000);
    expect(text).toContain("[truncated]");
    expect(text).toContain("newest");
    expect(text).toContain("[earlier comments omitted]");
    expect(text).not.toContain("old x");
  });
});
