import { describe, expect, it } from "vitest";
import {
  activeTurnLabel,
  activeTurnLabelText,
  agentMailLead,
  failureNotice,
  sameModelFailure,
  rejectedModel,
  formatTurnDuration,
  parseAgentMail,
  retryNoticeText,
  turnStatusLabel,
  turnVerdict,
  workedSeconds,
  workStart,
} from "./agent-cycle";

describe("turn status", () => {
  it("formats durations", () => {
    expect(formatTurnDuration(9)).toBe("9s");
    expect(formatTurnDuration(62)).toBe("1m 2s");
    expect(formatTurnDuration(3725)).toBe("1h 2m 5s");
    expect(formatTurnDuration(776_050)).toBe("8d 23h");
  });

  it("labels settled turns even without a duration", () => {
    expect(turnStatusLabel(null)).toBe("Details");
    expect(turnStatusLabel(null, "failure")).toBe("Failed");
    expect(turnStatusLabel(null, "cancellation")).toBe("Stopped");
    expect(turnStatusLabel(83, turnVerdict("completed"))).toBe("Worked for 1m 23s");
    expect(turnStatusLabel(5, turnVerdict("stopped"))).toBe("Interrupted after 5s");
    expect(turnStatusLabel(3, turnVerdict("failed"))).toBe("Failed after 3s");
    expect(turnStatusLabel(3, turnVerdict("paused"))).toBe("Failed after 3s");
  });

  it("measures settled turns and ignores a missing end", () => {
    const startedAt = "2026-12-06T10:00:00Z";
    expect(workedSeconds({ startedAt, endedAt: "2026-12-06T10:01:02Z" })).toBe(62);
    expect(workedSeconds({ startedAt, endedAt: "0001-01-01T00:00:00Z" })).toBeNull();
    expect(workedSeconds({ startedAt })).toBeNull();
  });

  it("counts from the first agent output instead of the sent prompt", () => {
    const startedAt = "2026-12-06T10:00:00Z";
    const endedAt = "2026-12-06T10:01:02Z";
    expect(workedSeconds({ startedAt, workingAt: "2026-12-06T10:00:12Z", endedAt })).toBe(50);
    expect(workedSeconds({ startedAt, workingAt: "0001-01-01T00:00:00Z", endedAt })).toBe(62);
    expect(workStart({ workingAt: "0001-01-01T00:00:00Z" })).toBeUndefined();
    expect(workStart({ workingAt: endedAt })).toBe(endedAt);
  });

  it("prefers stopping, then live activity, then thinking for the tail line", () => {
    expect(activeTurnLabelText(activeTurnLabel({ activityText: "Running npm test", thinking: true, stopping: true }))).toBe("Stopping…");
    expect(activeTurnLabelText(activeTurnLabel({ activityText: "Running npm test", thinking: true }))).toBe("Running npm test");
    expect(activeTurnLabelText(activeTurnLabel({ thinking: true }))).toBe("Thinking");
    expect(activeTurnLabelText(activeTurnLabel({ thinking: false }))).toBe("Working…");
    expect(activeTurnLabelText(activeTurnLabel({ thinking: false, sendingTo: "Codex" }))).toBe("Sending to Codex…");
  });
});

describe("provider retries", () => {
  it("states the attempt and puts the cause on its own line", () => {
    expect(retryNoticeText("Codex", "attempt 2 of 5 · stream disconnected before completion")).toBe(
      "Codex hit a temporary problem and is retrying. Retry 2 of 5.\nstream disconnected before completion",
    );
  });

  it("calls a rate limit by its name", () => {
    expect(retryNoticeText("Claude", "attempt 1 · 429 Too Many Requests")).toBe(
      "Claude is rate-limited and retrying. Retry 1.\n429 Too Many Requests",
    );
  });
});

describe("turn failures", () => {
  it("recognizes the same Codex refusal in both saved forms and keeps the original model", () => {
    const message = "The 'old-model' model is not supported when using Codex with a ChatGPT account.";
    const event = { code: "modelNotFound", message };
    const result = { code: "provider_error", failureKind: "providerResponseFailed", message };
    expect(sameModelFailure(event, result)).toBe(true);
    expect(sameModelFailure(event, { ...result, message: "Other failure" })).toBe(false);
    expect(sameModelFailure({ message: "Oops" }, { message: "Oops" })).toBe(false);
    expect(rejectedModel(result, "next-model")).toBe("old-model");
    expect(rejectedModel({ code: "usage_limit", message: "Usage limit reached" }, "allowed")).toBeUndefined();
    expect(failureNotice({ ...result, agent: "Codex", model: "next-model" })).toEqual({
      text: "Codex couldn't use old-model. Pick another model and send again.",
      detail: message,
    });
  });

  it("words each failure code", () => {
    expect(failureNotice({ agent: "Codex", code: "provider_exited" })).toMatchObject({
      text: "Codex stopped while this response was in progress. You can continue in this conversation.",
      canContinue: true,
    });
    expect(failureNotice({ agent: "Claude", code: "auth_required", message: "Not logged in" })).toMatchObject({
      text: "Claude is not signed in.",
      setup: "sign-in",
      detail: "Not logged in",
    });
    expect(failureNotice({ agent: "Codex", code: "model_unavailable", model: "gpt-9" }).text).toBe(
      "Codex couldn't use gpt-9. Pick another model and send again.",
    );
    expect(failureNotice({ agent: "Codex", code: "transient", message: "Upstream closed the stream." }).text).toBe(
      "Codex couldn't finish this response: Upstream closed the stream.",
    );
    expect(failureNotice({ agent: "Codex", code: "context_full" }).text).toBe(
      "Codex couldn't finish this response. Open Details for more information.",
    );
  });

  it("leaves usage limits to the card above the composer", () => {
    expect(failureNotice({ agent: "Codex", code: "usage_limit" }).hidden).toBe(true);
  });

  it("recognizes the ACP sign-in error in saved chat history", () => {
    expect(failureNotice({
      agent: "Antigravity",
      code: "provider_error",
      failureKind: "providerResponseFailed",
      message: '{"code":-32000,"message":"Authentication required"}',
    })).toEqual({
      text: "Antigravity is not signed in.",
      detail: undefined,
      setup: "sign-in",
    });
  });
});

describe("agent mail", () => {
  it("reads the sender and splits the subject from the body", () => {
    const mail = parseAgentMail(
      "[Soviff mail · escalation] Worker finished its turn without a report\nFrom: thread-1 · Run: r1 · Message: m1 · Dispatch: d1\n\nThe worker ended its turn without sending worker_done.",
    );
    expect(mail).toEqual({
      kind: "escalation",
      subject: "Worker finished its turn without a report",
      from: "thread-1",
      meta: "From: thread-1 · Run: r1 · Message: m1 · Dispatch: d1",
      body: "The worker ended its turn without sending worker_done.",
    });
    expect(agentMailLead("escalation")).toBe("Update from");
    expect(parseAgentMail("Plain prompt")).toBeNull();
  });
});
