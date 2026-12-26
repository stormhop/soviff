import { describe, expect, it } from "vitest";
import { threadLocation } from "./ReviewDiscussion";

describe("discussion locations", () => {
  const thread = { id: "a", path: "worker.go", text: "hello", context: "" };
  it("distinguishes general comments from file comments and real line numbers", () => {
    expect(threadLocation({ ...thread, path: "", context: "Old line 0" })).toEqual({
      line: undefined,
      snippet: "",
    });
    expect(threadLocation({ ...thread, context: "Line 0" })).toEqual({ line: undefined, snippet: "" });
    expect(threadLocation({ ...thread, context: "Old line 14" }).line).toBe(-14);
    expect(threadLocation({ ...thread, context: "Line 16" }).line).toBe(16);
  });
  it("keeps the GitHub snippet separate from the signed location", () => {
    const snippet = "@@ -7 +8 @@\n-old\n+new";
    expect(threadLocation({ ...thread, context: snippet, line: -7 })).toEqual({ line: -7, snippet });
  });
});
