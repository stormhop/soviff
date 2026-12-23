import { describe, expect, it } from "vitest";
import { accountLabel, creditsLabel, formatUsageRefreshError, planLabel } from "./provider-usage";

describe("formatUsageRefreshError", () => {
  it("formats coded usage_timeout errors with provider name", () => {
    const err = Object.assign(new Error("Codex usage refresh timed out"), {
      code: "usage_timeout",
    });
    expect(formatUsageRefreshError("codex", err)).toBe(
      "Codex did not respond in time. Try refreshing again.",
    );
  });

  it("formats raw context deadline exceeded errors gracefully", () => {
    expect(
      formatUsageRefreshError("antigravity", new Error("context deadline exceeded")),
    ).toBe("Antigravity did not respond in time. Try refreshing again.");
  });

  it("strips Error prefix for regular Error instances", () => {
    expect(
      formatUsageRefreshError("claude", new Error("Authentication required")),
    ).toBe("Authentication required");
  });

  it("shows what the agent reported from a saved failure", () => {
    expect(
      formatUsageRefreshError("antigravity", { code: "usage_agent_reported", message: "Not available in your location." }),
    ).toBe("Antigravity usage is unavailable. The agent reported: Not available in your location.");
  });
});

describe("workspace plans", () => {
  it.each([
    ["team", "Team"],
    ["enterprise_cbp_usage_based", "Enterprise"],
    ["ent26", "Enterprise"],
    ["self_serve_business_usage_based", "Business"],
    ["max_20x", "Max 20x"],
    ["prolite", "Pro Lite"],
    ["unknown", ""],
    [undefined, ""],
  ])("names %s", (plan, label) => expect(planLabel(plan)).toBe(label));

  it("describes spend and credits", () => {
    expect(creditsLabel({ unit: "credits", unlimited: true })).toBe("Unlimited credits");
    expect(creditsLabel({ unit: "credits", balance: 1250.4 })).toBe("Credits left: 1,250");
    expect(creditsLabel({ unit: "currency", currency: "USD", spent: 25, limit: 100 })).toBe("Spent $25.00 of $100.00");
    expect(creditsLabel({ unit: "currency", currency: "USD", spent: 25 })).toBe("Spent $25.00, no limit set");
    expect(creditsLabel()).toBe("");
  });

  it("adds the organization only when two sign-ins share an email", () => {
    const work = { id: "1", provider: "codex", name: "a@b.c", organization: "Acme" };
    const personal = { id: "2", provider: "codex", name: "a@b.c" };
    expect(accountLabel(work, [work, personal])).toBe("a@b.c · Acme");
    expect(accountLabel(personal, [work, personal])).toBe("a@b.c");
    expect(accountLabel(work, [work, { ...personal, provider: "claude" }])).toBe("a@b.c");
  });
});
