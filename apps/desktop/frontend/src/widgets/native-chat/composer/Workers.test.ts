import type { Worker } from "../../../shared/api/orchestration";
import { latestTeamWork } from "./TeamWorkers";
import { shortTaskTitle } from "./model/task-title";
import { describe, expect, it } from "vitest";
import { formatWorkerAction, formatWorkerTokens } from "./Workers";

describe("formatWorkerAction", () => {
  it("returns empty string when provider reported no action", () => {
    expect(formatWorkerAction(undefined)).toBe("");
    expect(formatWorkerAction({ kind: "command", target: "   " })).toBe("");
  });

  it("formats active and completed file changes and commands", () => {
    expect(
      formatWorkerAction({ kind: "file_change", target: "src/app.go", active: true }),
    ).toBe("Editing src/app.go");
    expect(
      formatWorkerAction({ kind: "file_change", target: "src/app.go", active: false }),
    ).toBe("Edited src/app.go");
    expect(
      formatWorkerAction({ kind: "command", target: "go test ./...", active: true }),
    ).toBe("Running go test ./...");
    expect(
      formatWorkerAction({ kind: "command", target: "go test ./...", active: false }),
    ).toBe("Ran go test ./...");
  });

  it("formats read, search, and mcp actions", () => {
    expect(formatWorkerAction({ kind: "read", target: "README.md", active: true })).toBe(
      "Reading README.md",
    );
    expect(formatWorkerAction({ kind: "search", target: "useWorkers", active: false })).toBe(
      "Searched useWorkers",
    );
    expect(
      formatWorkerAction({ kind: "mcp_tool", target: "github / search", active: true }),
    ).toBe("Running github / search");
  });
});

describe("formatWorkerTokens", () => {
  it("formats token counts compactly", () => {
    expect(formatWorkerTokens(undefined)).toBe("");
    expect(formatWorkerTokens(0)).toBe("");
    expect(formatWorkerTokens(420)).toBe("420");
    expect(formatWorkerTokens(1460)).toBe("1.5k");
    expect(formatWorkerTokens(12400)).toBe("12k");
    expect(formatWorkerTokens(1250000)).toBe("1.3M");
  });
});

describe("latest team work", () => {
  const worker = (id: string, taskId: string, reviewOf?: string): Worker => ({
    id, taskId, reviewOf, coordinator: "owner", threadId: id, title: id, workspaceId: "main",
    agent: "test", status: "succeeded", role: reviewOf ? "review" : "implementation",
  });
  it("uses only the current implementation attempt and its review", () => {
    const current = worker("v2", "task");
    const verdict = worker("r2", "check2", current.id);
    expect(latestTeamWork([worker("v1", "task"), worker("r1", "check1", "v1"),current,verdict])).toEqual([current,verdict]);
  });
  it("ignores superseded reviews when the fix is queued and keeps independent jobs", () => {
    const main=worker("a","md"), extra=worker("b","json");
    expect(latestTeamWork([main, extra, {...worker("old","check",main.id),superseded:true}])).toEqual([main,extra]);
  });
});

describe("short team task titles", () => {
  it("removes the legacy task prefix while keeping current titles intact", () => {
    expect(shortTaskTitle("# Task: Audit the repository")).toBe("Audit the repository");
    expect(shortTaskTitle("Review the findings")).toBe("Review the findings");
    expect(shortTaskTitle("Review · # Task: Audit the repository")).toBe("Review · Audit the repository");
    expect(shortTaskTitle(undefined)).toBe("");
  });
});
