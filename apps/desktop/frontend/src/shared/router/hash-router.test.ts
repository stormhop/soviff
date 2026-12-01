import { describe, expect, it } from "vitest";
import { formatHash, parseHash } from "./hash-router";

describe("hash router", () => {
  it("parses and formats all application routes", () => {
    expect(parseHash("")).toEqual({ screen: "agent" });
    expect(parseHash("#/agent")).toEqual({ screen: "agent" });
    expect(parseHash("#/agent/thread-42")).toEqual({ screen: "agent", threadId: "thread-42" });
    expect(parseHash("#/agent/%E0%A4%A")).toEqual({ screen: "agent" });
    expect(parseHash("#/welcome")).toEqual({ screen: "welcome" });
    expect(parseHash("#/review")).toEqual({ screen: "review" });
    expect(parseHash("#/settings")).toEqual({ screen: "settings", tab: "providers" });
    expect(parseHash("#/settings/harness")).toEqual({ screen: "settings", tab: "harness" });
    expect(parseHash("#/settings/providers?provider=codex")).toEqual({
      screen: "settings",
      tab: "providers",
      providerId: "codex",
    });
    expect(parseHash("#/settings/unknown")).toEqual({ screen: "settings", tab: "providers" });

    expect(formatHash({ screen: "welcome" })).toBe("#/welcome");
    expect(formatHash({ screen: "review" })).toBe("#/review");
    expect(formatHash({ screen: "agent" })).toBe("#/agent");
    expect(formatHash({ screen: "agent", threadId: "abc" })).toBe("#/agent/abc");
    expect(formatHash({ screen: "settings", tab: "git" })).toBe("#/settings/git");
    expect(formatHash({ screen: "settings", tab: "providers", providerId: "claude" })).toBe(
      "#/settings/providers?provider=claude",
    );
  });
});
