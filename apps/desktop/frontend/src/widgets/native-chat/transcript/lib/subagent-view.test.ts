import { describe, expect, it } from "vitest";
import { createInitialThreadsNormalizedState, reduceThreadsEvent } from "../../../../entities/session/model/threads-store";
import type { Event, Item } from "../../../../entities/session/model/types";
import { backgroundWorkFromItem } from "../../model/background-work";
import { subagentStepText, subagentView } from "./subagent-view";

function subagent(overrides: Partial<Item> = {}, payload: Record<string, unknown> = {}): Item {
  return {
    id: "sub-1",
    turnId: "turn-1",
    kind: "subagent",
    status: "in_progress",
    payload: { name: "Explore code", prompt: "Find it", status: "working", ...payload },
    ...overrides,
  };
}

describe("subagent view", () => {
  it("reports live steps, needs-you and the latest step", () => {
    const view = subagentView(
      subagent({}, {
        needsYou: true,
        taskId: "task-1",
        background: true,
        steps: [
          { id: "a", kind: "message", title: "Looking", status: "completed" },
          { id: "b", kind: "command", title: "go test ./...", status: "running" },
        ],
      }),
    );
    expect(view.state).toBe("needs-you");
    expect(view.latest?.title).toBe("go test ./...");
    expect(view.background).toBe(true);
    expect(view.taskId).toBe("task-1");
    expect(subagentStepText(view.latest!)).toBe("Running go test ./...");
  });

  it("maps finished, failed and stopped subagents", () => {
    expect(subagentView(subagent({ status: "completed" }, { result: "Done" })).state).toBe("completed");
    expect(subagentView(subagent({ status: "failed" })).state).toBe("failed");
    expect(subagentView(subagent({ status: "failed", endedAs: "stopped" })).state).toBe("stopped");
    expect(subagentView(subagent({ status: "failed", endedAs: "interrupted" })).state).toBe("stopped");
  });

  it("keeps the result of older Codex agent states", () => {
    const view = subagentView(subagent({ status: "completed" }, { agentsStates: { child: { Status: "completed", Message: "All good" } } }));
    expect(view.result).toBe("completed · All good");
  });

  it("lists only running subagents and background commands as background work", () => {
    expect(backgroundWorkFromItem(subagent())?.kind).toBe("subagent");
    expect(backgroundWorkFromItem(subagent({ status: "completed" }))).toBeNull();
    const command: Item = { id: "c", turnId: "t", kind: "command", status: "in_progress", payload: { command: "make", background: true, taskId: "x" } };
    expect(backgroundWorkFromItem(command)).toMatchObject({ kind: "command", title: "make", taskId: "x" });
    expect(backgroundWorkFromItem({ ...command, payload: { command: "ls" } })).toBeNull();
  });

  it("applies item.updated to the stored item", () => {
    let state = createInitialThreadsNormalizedState();
    const started: Event = { seq: 1, threadId: "t1", turnId: "turn-1", itemId: "sub-1", type: "item.started", time: "2026-12-01T10:00:00Z", data: subagent() };
    const updated: Event = {
      seq: 2,
      threadId: "t1",
      turnId: "turn-1",
      itemId: "sub-1",
      type: "item.updated",
      time: "2026-12-01T10:00:01Z",
      data: subagent({}, { steps: [{ id: "s", kind: "read", title: "README.md", status: "completed" }] }),
    };
    state = reduceThreadsEvent(state, started);
    state = reduceThreadsEvent(state, updated);
    expect(subagentView(state.itemsById["sub-1"]).steps).toHaveLength(1);
    expect(state.itemIdsByThread.t1).toEqual(["sub-1"]);
  });
});
