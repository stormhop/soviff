import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { TooltipProvider } from "../../../shared/ui/tooltip";
import { MarkdownContent } from "./MarkdownContent";

describe("MarkdownContent", () => {
  it("renders headings, lists, blockquotes, links, tables, and code blocks with copy button", () => {
    const md = [
      "# Heading One",
      "## Heading Two",
      "",
      "1. First item",
      "2. Second item",
      "",
      "- [x] Done task",
      "- [ ] Open task",
      "",
      "> A quoted line with `inline()` code and [Soviff](https://soviff.dev).",
      "",
      "| File | Status |",
      "| --- | --- |",
      "| main.go | Modified |",
      "",
      "```go",
      "func main() {}",
      "```",
    ].join("\n");

    const html = renderToStaticMarkup(createElement(TooltipProvider, null, createElement(MarkdownContent, { text: md })));
    expect(html).toContain("<h1>Heading One</h1>");
    expect(html).toContain("<h2>Heading Two</h2>");
    expect(html).toContain("<ol>");
    expect(html).toContain("<li>First item</li>");
    expect(html).toContain('role="checkbox"');
    expect(html).toContain("<blockquote>");
    expect(html).toContain('<code class="whitespace-nowrap">inline()</code>');
    expect(html).toContain('href="https://soviff.dev"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('class="native-chat-table-scroll scrollbar-sleek overflow-x-auto overflow-y-hidden"');
    expect(html).toContain("<th>File</th>");
    expect(html).toContain("<td>main.go</td>");
    expect(html).toContain('data-native-chat-code-block');
    expect(html).toContain('data-lang="go"');
    expect(html).toContain('aria-label="Copy code"');
    expect(html).toContain('aria-label="Wrap code"');
    expect(html).toContain("func main() {}");
  });

  it("keeps a short shortcut on one line and lets long commands wrap", () => {
    const html = renderToStaticMarkup(
      createElement(MarkdownContent, { text: "Press `⌘ F` to find `git diff --stat HEAD`." }),
    );
    expect(html).toContain('<code class="whitespace-nowrap">⌘ F</code>');
    expect(html).toContain("<code>git diff --stat HEAD</code>");
  });

  it("preserves local file URLs with a line reference", () => {
    const html = renderToStaticMarkup(createElement(MarkdownContent, { text: "[Migration](file:///tmp/schema.sql#L12)" }));
    expect(html).toContain('class="md-link"');
  });

  it("blocks unsafe javascript links", () => {
    const html = renderToStaticMarkup(
      createElement(MarkdownContent, { text: "[click](javascript:alert(1))" }),
    );
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("<a ");
    expect(html).toContain("<span>click</span>");
  });

  it("renders local file links as buttons instead of navigating the webview", () => {
    const html = renderToStaticMarkup(
      createElement(MarkdownContent, {
        text: "[Doc](</Users/storm/Library/Application Support/Soviff/worktrees/abc/docs/spec.md:88>)",
      }),
    );
    expect(html).not.toContain("<a ");
    expect(html).toContain('class="md-link"');
    expect(html).toContain("Doc</button>");
  });
});
