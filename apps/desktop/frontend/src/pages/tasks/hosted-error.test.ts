import { describe, expect, it } from "vitest";
import { formatHostedError } from "./hosted-error";

describe("formatHostedError", () => {
  it("explains removed GitLab labels without exposing an untrusted label name", () => {
    expect(formatHostedError("GitLab", new Error("Merge request label does not exist: stale"))).toContain("no longer exists");
    expect(formatHostedError("GitLab", new Error("GitLab returned incomplete merge request labels"))).toContain("incomplete label list");
  });

  it("explains stale revisions and inaccessible GitLab resources", () => {
    expect(formatHostedError("GitHub", new Error("GitHub (example.test): 409 Conflict"))).toContain("new revision");
    expect(formatHostedError("GitLab", new Error("GitLab (example.test): 409 Conflict"))).toContain("new revision");
    expect(formatHostedError("GitLab", new Error("GitLab (example.test): 404 Not Found"))).toContain("cannot access");
  });

  it.each([
    ["hosted_timeout", "GitLab did not respond in time."],
    ["hosted_unreachable", "Could not connect to GitLab."],
    ["hosted_invalid_response", "GitLab returned an invalid response."],
  ])("localizes %s using the active provider", (code, expected) => {
    const error = Object.assign(new Error("Transport failed"), { code });
    expect(formatHostedError("GitLab", error)).toContain(expected);
  });

  it.each([
    ["context deadline exceeded", "did not respond in time"],
    ['Get "https://private.test?q=401": net/http: timeout awaiting response headers', "did not respond in time"],
    ['Get "https://private.test?q=timeout": dial tcp: lookup private.test: no such host', "Could not connect"],
    ["GitHub (private.test): 504 Gateway Timeout", "did not respond in time"],
    ["GitHub (private.test): 502 Bad Gateway", "temporarily unavailable"],
    ["gh: API rate limit exceeded (HTTP 403)", "request limit reached"],
    ["GitHub (private.test): 403 Forbidden", "denied access"],
    ["GitHub (private.test): 401 Unauthorized", "sign-in"],
    ["unexpected end of JSON input", "invalid response"],
    ['Get "https://private.test?q=task": EOF', "request to GitHub failed"],
  ])("handles %s without exposing transport details", (raw, expected) => {
    const text = formatHostedError("GitHub", new Error(raw));
    expect(text).toContain(expected);
    expect(text).not.toMatch(/Error:|private\.test|dial tcp|https:|deadline exceeded/);
  });

  it("preserves actionable validation messages including issue numbers", () => {
    const reason = "Issue #503 is already closed";
    expect(formatHostedError("GitLab", new Error(reason))).toBe(reason);
  });

  it("uses the original server text instead of its translation", () => {
    const error = Object.assign(new Error("Проект не принадлежит выбранной области."), { source: "Project does not belong to the selected space" });
    expect(formatHostedError("GitHub", error)).toBe("Project does not belong to the selected space");
  });
});
