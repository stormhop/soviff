import { describe, expect, it } from "vitest";
import { describeError, problemReportUrl } from "./problem-report";

describe("Problem report", () => {
  it("fills in the version and platform of the bug form", () => {
    const url = new URL(problemReportUrl({ version: "0.1.0", os: "darwin", arch: "arm64" }));
    expect(url.pathname).toBe("/stormhop/soviff/issues/new");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      template: "bug_report.yml", version: "0.1.0", platform: "macOS (Apple Silicon)",
    });
  });

  it("opens the form without app details", () => {
    expect(new URL(problemReportUrl()).searchParams.toString()).toBe("template=bug_report.yml");
  });

  it("keeps the message when WebKit leaves it out of the stack", () => {
    const error = new Error("Broken view");
    error.stack = "render@app.js:1:1";
    expect(describeError(error)).toBe("Error: Broken view\nrender@app.js:1:1");
    expect(describeError("plain")).toBe("plain");
  });
});
