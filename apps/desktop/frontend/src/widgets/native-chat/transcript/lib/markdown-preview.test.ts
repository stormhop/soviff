import { describe, expect, it } from "vitest";
import { markdownPreview } from "./markdown-preview";

describe("markdownPreview", () => {
  it("shows a formatted report as one readable line", () => {
    expect(markdownPreview("**Verdict: changes_requested.** Found a gap.\n\n### Finding\n\n- `api-proxy` loses [context](src/a.ts)\n- Add a test"))
      .toBe("Verdict: changes_requested. Found a gap. Finding api-proxy loses context Add a test");
  });
  it("keeps plain text and code", () => {
    expect(markdownPreview("Update snake_case_name * 2?")).toBe("Update snake_case_name * 2?");
    expect(markdownPreview("Run:\n```sh\nmake test\n```")).toBe("Run: make test");
  });
});
