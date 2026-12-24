import { describe, expect, it } from "vitest";
import { primaryAction } from "./SourceControl";
import { relativeTime } from "../../shared/lib/relative-time";
import { resumeCommand } from "../session-history/SessionHistory";

const file = { path: "a.ts", status: "M" };

describe("source control primary action", () => {
  it("distinguishes existing remote branches, deleted upstreams and separate push targets", () => {
    const clean = { staged: [], unstaged: [], upstreamBranch: "" };
    expect(primaryAction({ ...clean, trackingRemotes: ["origin"] })).toBe("Track Branch");
    expect(primaryAction({ ...clean, trackingRemotes: ["team", "fork"] })).toBe("Track Branch");
    expect(primaryAction({ ...clean, upstreamBranch: "main", upstreamGone: true })).toBe("Fetch");
    const diverged = { ...clean, upstreamBranch: "main", ahead: 1, behind: 1 };
    expect(primaryAction({ ...diverged, upstreamRemote: "origin", preferredRemote: "fork" })).toBe("Pull");
    expect(primaryAction({ ...diverged, upstreamRemote: "." })).toBe("Pull");
    expect(primaryAction({ ...clean, trackingRemotes: ["team"], staged: [file] })).toBe("Commit");
  });

  it("moves from staging to commit to remote sync", () => {
    expect(primaryAction({ staged: [], unstaged: [file], upstreamBranch: "main" })).toBe("Stage Files");
    expect(primaryAction({ staged: [file], unstaged: [file], upstreamBranch: "main" })).toBe("Commit");
    expect(primaryAction({ staged: [], unstaged: [], upstreamBranch: "" })).toBe("Publish Branch");
    expect(primaryAction({ staged: [], unstaged: [], upstreamBranch: "main", behind: 2 })).toBe("Pull");
    expect(primaryAction({ staged: [], unstaged: [], upstreamBranch: "main", behind: 2, ahead: 1 })).toBe("Sync");
    expect(primaryAction({ staged: [], unstaged: [], upstreamBranch: "main", ahead: 1 })).toBe("Push");
  });
});

describe("agent sessions", () => {
  const now = Date.parse("2026-12-04T12:00:00Z");
  it("formats compact relative times", () => {
    expect(relativeTime("2026-12-04T11:59:40Z", now)).toBe("now");
    expect(relativeTime("2026-12-04T11:30:00Z", now)).toBe("30m");
    expect(relativeTime("2026-12-04T07:00:00Z", now)).toBe("5h");
    expect(relativeTime("2026-12-03T10:00:00Z", now)).toBe("yesterday");
    expect(relativeTime("2026-12-01T10:00:00Z", now)).toBe("3d");
    expect(relativeTime("bad", now)).toBe("");
  });
  it("builds the CLI resume command for each agent", () => {
    expect(resumeCommand({ agent: "codex", id: "019a" })).toBe("codex resume 019a");
    expect(resumeCommand({ agent: "claude", id: "abc" })).toBe("claude --resume abc");
  });
});
