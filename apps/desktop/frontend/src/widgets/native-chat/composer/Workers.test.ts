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
