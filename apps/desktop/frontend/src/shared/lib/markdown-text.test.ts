import { describe, expect, it } from "vitest";
import { plainText, readableMarkdown } from "./markdown-text";

describe("plainText", () => {
  it("shows a bot comment as readable text", () => {
    const body = "<!-- ai-ops:ai-review-finding:12f39c77 --> **[medium] Batches of `getLoader()`/`getRefLoader()`** — see [the file](https://lab.test/a.ts)\n\n- first\n- second";
    expect(plainText(body)).toBe("[medium] Batches of getLoader()/getRefLoader() — see the file first second");
  });

  it("keeps names with underscores and plain operators", () => {
    expect(plainText("Use snake_case_name and 2 * 3 * 4 in __init__")).toBe("Use snake_case_name and 2 * 3 * 4 in init");
    expect(plainText("Call `Array<string>` _now_")).toContain("now");
  });
});

describe("readableMarkdown", () => {
  it("removes hidden comments but keeps the rest of the line and code samples", () => {
    expect(readableMarkdown("<!-- id --> **Title**\n\n```html\n<!-- kept -->\n```")).toBe("**Title**\n\n```html\n<!-- kept -->\n```");
    expect(readableMarkdown("Text <!-- never closed")).toBe("Text");
  });

  it("keeps the title of a collapsed section", () => {
    const text = readableMarkdown("<details><summary>How to <b>fix</b></summary>\n\nBody\n</details>");
    expect(text).toContain("**How to fix**");
    expect(text).toContain("Body");
    expect(text).not.toContain("<");
  });
});
