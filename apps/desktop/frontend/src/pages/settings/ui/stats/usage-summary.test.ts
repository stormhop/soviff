import { describe, expect, it } from "vitest";
import { estimate, providerName, sources, summarize } from "./usage-summary";

describe("usage summary", () => {
  it("keeps historical ACP agents distinct without showing UUIDs", () => {
    expect(providerName("acp-35c766f7-b145-481c-8d62-40e21015c18a")).toBe(
      "ACP · 35c766",
    );
    expect(providerName("acp-local")).toBe("acp-local");
    expect(providerName("codex")).toBe("Codex");
  });

  it("includes silent UTC dates and separates pricing sources", () => {
    const row = {
      provider: "claude",
      model: "opus",
      project: "Notes",
      tokens: 30,
      turns: 2,
      reported: 2,
      inferred: 0,
      reportedTurns: 1,
      inferredTurns: 0,
      day: "2026-03-08",
    };
    const result = summarize(
      {
        start: "2026-03-07",
        chats: 2,
        sessions: [],
        daily: [
          row,
          {
            ...row,
            provider: "codex",
            tokens: 10,
            turns: 1,
            reported: 0,
            reportedTurns: 0,
            inferred: 0.1,
            inferredTurns: 1,
          },
        ],
      },
      7,
    );
    expect(result.series.map((p) => p.total)).toEqual([0, 40, 0, 0, 0, 0, 0]);
    expect(sources({ ...row, turns: 1 })).toBe("Provider-reported");
    expect(estimate(result.totals)).toBe("$2.10");
    expect(sources(result.totals)).toBe(
      "$2.00 provider-reported · $0.10 inferred pricing · 1 unpriced turn",
    );
    expect(estimate({ ...row, reportedTurns: 0 })).toBe("n/a");
    expect(estimate({ ...row, reported: 0 })).toBe("$0.00");
  });
});
