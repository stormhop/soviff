import { expect, it } from "vitest";
import type { Agent } from "../../shared/api/activity";
import { agentLane, agentRevision, groupAgents, lanes } from "./agent-lanes";

const now = Date.parse("2026-12-12T10:00:00Z");
function session(id: string, status: string, age = 0): Agent {
  return {
    id,
    status,
    title: id,
    workspaceId: "workspace",
    provider: "test",
    model: "",
    updatedAt: new Date(now - age * 60000).toISOString(),
    preview: "",
    approvalId: "",
    approvalKind: "",
    children: [],
  };
}

it("keeps approvals ahead of work and orders results within their group", () => {
  const running = session("active", "running");
  const waiting = { ...session("input", "running"), approvalId: "ask" };
  const error = session("error", "failed");
  const paused = session("paused", "paused");
  const done = session("done", "completed", 2);
  const recent = session("recent", "completed");
  const old = session("old", "completed", 30);
  const rows = groupAgents([recent, paused, running, error, done, waiting, old], now);
  expect(lanes.flatMap((lane) => rows[lane])).toEqual([paused, waiting, running, error, recent, done, old]);
  expect(rows.Done).toEqual([recent, done]);
  expect(rows.Idle).toEqual([old]);
  expect(agentLane(session("start", "starting"), now)).toBe("Working");
  expect(agentLane(session("approval", "waiting_approval"), now)).toBe("Needs You");
});

it("shows new requests even if the previous one was hidden at the same timestamp", () => {
  const working = session("active", "running");
  const first = { ...working, approvalId: "first" };
  const second = { ...working, approvalId: "second" };
  expect(agentRevision(first)).not.toBe(agentRevision(working));
  expect(agentRevision(second)).not.toBe(agentRevision(first));
  expect(agentRevision(working)).not.toBe(agentRevision(session("active", "running", 1)));
});
