import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { TooltipProvider } from "../../../shared/ui/tooltip";
import { MarkdownContent } from "./MarkdownContent";
import { continuesTable } from "./lib/chat-markdown";

describe("MarkdownContent", () => {
  it("keeps a task checkbox on the line of its text and wraps text next to a nested list", () => {
    const html = renderToStaticMarkup(createElement(TooltipProvider, null, createElement(MarkdownContent, { text: "- [ ] Parent\n  - Child" })));
    expect(html).toMatch(/data-slot="checkbox"[^>]*class="[^"]*\binline-grid\b/);
    expect(html).toContain("<span>Parent</span>");
    expect(html).toContain("<li>Child</li>");
  });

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
    expect(html).toMatch(/<span[^>]*role="button"[^>]*>Doc<\/span>/);
  });
});

function render(text: string, prefix?: { id: string; text: string }[]) {
  return renderToStaticMarkup(
    createElement(TooltipProvider, null, createElement(MarkdownContent, { text, itemId: "last", prefix })),
  );
}

describe("Chat Markdown tables", () => {
  it("preserves alignment, code pipes, links, breaks and the final column", () => {
    const html = render([
      "| `a|b` | Middle | Result |",
      "| :--- | :---: | ---: |",
      "| `one||two` | line<br>two<BR />three | **done** |",
      "| `a\\|b` | [A|B](https://example.org/a) | ✅ |",
      "| left \\| right | ``a`|b`` | `<br>` |",
    ].join("\r\n"));
    expect(html).toContain('style="text-align:left"><code class="whitespace-nowrap">a|b</code>');
    expect(html).toContain('style="text-align:center">line<br/>');
    expect(html).toContain('style="text-align:right"><strong>done</strong>');
    expect(html).toContain("one||two</code>");
    expect(html).toContain(">A|B</a>");
    expect(html).toContain("left | right");
    expect(html).toContain("a`|b</code>");
    expect(html).toContain("&lt;br&gt;</code>");
    expect(html.match(/<br\/>/g)).toHaveLength(2);
    expect(html.match(/<td\b/g)).toHaveLength(9);
  });

  it("keeps short, empty and extra cells readable and stops at trailing prose", () => {
    const html = render("A | B\n--|--\n1 | 2\n| only |\n| | |\n| 3 | 4 | 5 |\nNext **paragraph**.");
    expect(html).toContain("<td>only</td><td></td>");
    expect(html).toContain("<td>4 | 5</td>");
    expect(html.indexOf("</table>")).toBeLessThan(html.indexOf("Next <strong>paragraph</strong>"));
    expect(html).toContain("<p>Next <strong>paragraph</strong>.</p>");
  });

  it("supports nested and single-column tables without changing Markdown examples", () => {
    const html = render([
      "> | Column |",
      "> | --- |",
      "> | `a|b` |",
      "",
      "- Results",
      "",
      "  A | B",
      "  --- | ---",
      "  `x|y` | 100%",
      "",
      "~~~markdown",
      "| A | B |",
      "|---|---|",
      "| `a|b` | <br> |",
      "~~~",
    ].join("\n"));
    expect(html.match(/<table>/g)).toHaveLength(2);
    expect(html).toContain("x|y</code>");
    expect(html).toContain("| `a|b` | &lt;br&gt; |");
  });

  it("does not interpret arbitrary HTML, scripts or protocol links", () => {
    const html = render("| Name | Link |\n| --- | --- |\n| <br onclick='alert(1)'> | [click](javascript:alert(1)) |\n| <script>alert(1)</script> | safe |");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<br ");
    expect(html).not.toContain("javascript:");
    expect(html).toContain("<td>safe</td>");
  });

  it("keeps a merged table's local links associated with the original messages", () => {
    const html = render("| b | [second](./b.txt) |", [
      { id: "first", text: "| A | B |\n|---|---|\n| a | [first](./a.txt) |" },
    ]);
    expect(html).toMatch(/<span[^>]*data-chat-link-item="first"[^>]*>first<\/span>/);
    expect(html).toMatch(/<span[^>]*data-chat-link-item="last"[^>]*>second<\/span>/);
  });

  it("only joins a table header or body to its continuation", () => {
    const header = "| Name | Result |";
    const table = header + "\n|---|---:|";
    expect(continuesTable(header, "|---|---:|")).toBe(true);
    expect(continuesTable(table, "| First | ok |")).toBe(true);
    expect(continuesTable(table, table)).toBe(false);
    expect(continuesTable(table, "another paragraph")).toBe(false);
    expect(continuesTable("~~~md\n" + table, "| A | 1 |")).toBe(false);
    expect(continuesTable("git status | head", "ls | tail")).toBe(false);
  });

  it("preserves dollar amounts and typesets math outside code", () => {
    const html = render("Costs $5 to $10.\n\n| Input | Output |\n|---|---|\n| `$x$` | $x^2$ |\n| $|x|$ | absolute value |\n| $5 | $10 |\n\n$$\nx^2 + y^2\n$$");
    expect(html).toContain("Costs $5 to $10.");
    expect(html).toContain(">$x$</code>");
    expect(html).toContain('class="katex-display"');
    expect(html).toContain("<td>absolute value</td>");
    expect(html).toContain("<td>$5</td><td>$10</td>");
    expect(html.match(/class="katex"/g)).toHaveLength(3);
  });
});

describe("LaTeX delimiters", () => {
  const live = (text: string) => renderToStaticMarkup(createElement(TooltipProvider, null, createElement(MarkdownContent, { text, streaming: true })));
  const count = (html: string, name: string) => html.split(`class="${name}"`).length - 1;

  it("typesets inline and display formulas", () => {
    const html = render("Costs $5, where \\(a_1 * b_1\\) and \\(n\\) hold.\n\n\\[\n\\sum_{i=1}^n i\n= \\frac{n(n+1)}{2} \\\\[4pt]\n\\]\n\nSo \\[ x^2 \\] follows.\n\n$$\\int_0^1 x$$");
    expect(count(html, "katex")).toBe(5);
    expect(count(html, "katex-display")).toBe(3);
    expect(html).toContain("Costs $5, where ");
    expect(html).toContain(" follows.");
    expect(html).not.toContain("katex-error");
    expect(html).not.toContain("textstyle");
  });

  it("typesets formulas in lists, quotes and tables", () => {
    const html = render("- Item\n  \\[\n  x^2\n  \\]\n- Next\n\n> \\[\n> y^2\n> \\]\n\n| A | B |\n|---|---|\n| \\(|x|\\) | end |");
    expect(count(html, "katex")).toBe(3);
    expect(count(html, "katex-display")).toBe(2);
    expect(html).toContain("<td>end</td>");
    expect(html).toContain("Next");
    expect(html).not.toContain("katex-error");
  });

  it("leaves code, escaped brackets and plain words alone", () => {
    const html = render("`\\(x\\)` \\[WIP\\] \\(see note\\) \\[x\\](y) \\\\(z\\\\)\n\n```tex\n\\[ x^2 \\]\n```");
    expect(html).not.toContain("katex");
    expect(html).toContain("\\(x\\)</code>");
    expect(html).toContain("[WIP] (see note) [x](y)");
    expect(html).toContain("\\[ x^2 \\]");
    expect(render("[Part \\[1\\]](https://e.com)")).toContain("Part [1]");
  });

  it("holds an unfinished formula while streaming and never shows an error", () => {
    for (const formula of ["$$\n\\frac{a}{b}\n$$", "\\[\n\\frac{a}{b}\n\\]", "\\(\\frac{a}{b}\\)"]) {
      for (let end = 1; end <= formula.length; end++) {
        const html = live("Before\n\n" + formula.slice(0, end));
        expect(html).toContain("Before");
        expect(html).not.toContain("katex-error");
        if (end > 2 && end < formula.length) expect(html).not.toContain("frac");
      }
      expect(count(live("Before\n\n" + formula + "\n\nAfter"), "katex")).toBe(1);
    }
    expect(render("\\[ x^2")).toContain("[ x^2");
  });
});

it("attributes links in a long response to the right part", () => {
  const long = "A paragraph that keeps going for quite a while.\n\n".repeat(80);
  const html = render(long + "[Last](b.ts:2)", [{ id: "first", text: long + "[First](a.ts:1)\n" }]);
  expect(html).toMatch(/data-chat-link-item="first"[^>]*>First<\/span>/);
  expect(html).toMatch(/data-chat-link-item="last"[^>]*>Last<\/span>/);
});

describe("Provider markup", () => {
  const citation = ':codex-file-citation{path="/tmp/База знаний/Kurlo Flows.pdf" purpose="output"}';

  it("renders local citations in prose and tables with the correct source", () => {
    const html = render("PDF: " + citation + " and **more**.\n\n- " + citation);
    expect(html.match(/class="md-link"/g)).toHaveLength(2);
    expect(html).toContain('data-chat-link-item="last"');
    expect(html).toContain("Kurlo Flows.pdf</span> and <strong>more</strong>");
    expect(html).not.toContain("codex-file-citation");
    const table = render('| B | ::codex-file-citation{purpose="output" path="/tmp/Count [1] (2).pdf" artifact_kind="pdf"} |', [
      { id: "first", text: "| Name | File |\n|---|---|\n| A | " + citation + " |" },
    ]);
    expect(table).toMatch(/data-chat-link-item="first"[^>]*>Kurlo Flows.pdf<\/span>/);
    expect(table).toMatch(/data-chat-link-item="last"[^>]*>Count \[1\] \(2\).pdf<\/span>/);
  });

  it("leaves examples and unsupported directives alone", () => {
    const html = render([
      "`" + citation + "`", "~~~text", citation, "~~~", "",
      "    " + citation, "", "\\" + citation, "",
      ':codex-file-citation{path="javascript:alert(1)"}',
      ':codex-file-citation{path="/one" path="/two"}',
      ':codex-file-citation{path="/tmp/broken.pdf"',
    ].join("\n"));
    expect(html.match(/codex-file-citation/g)).toHaveLength(7);
    expect(html).not.toContain("md-link");
    expect(html).not.toContain("<a ");
  });

  it("keeps memory notes available without leaking transport metadata into prose", () => {
    const block = [
      "<oai-mem-citation>", "<citation_entries>", "MEMORY.md:10-15|note=[Project conventions]",
      "</citation_entries>", "<rollout_ids>", "internal-id", "</rollout_ids>", "</oai-mem-citation>",
    ].join("\n");
    for (const gap of ["\n", "\n\n"]) {
      const html = render("Report" + gap + block + '\n\n::browser-complete{title="Checked the page"}');
      expect(html).toContain("Report");
      expect(html).toContain("Checked the page");
      expect(html).toContain(">Memory sources</summary>");
      expect(html).toContain("MEMORY.md:10-15");
      expect(html).toContain("Project conventions");
      expect(html).not.toMatch(/oai-mem|internal-id|browser-complete/);
    }
    const title = render('::browser-complete{title="Checked (v2) [x]"}');
    expect(title).toContain("Checked (v2) [x]");
    expect(title).not.toContain("katex");
    expect(render("~~~xml\n" + block + "\n~~~")).toContain("oai-mem-citation");
  });

  it("handles filename line links and file URLs without enabling arbitrary schemes", () => {
    const html = render("[Readme](README.md:2) [Code](file:///tmp/x.go#L2-L3) [Column](main.go:22:5) [No](javascript:42)");
    expect(html.match(/class="md-link"/g)).toHaveLength(3);
    expect(html).toContain("<span>No</span>");
  });
});

it("holds an unfinished citation while streaming and keeps structured memory sources readable", () => {
  const html = renderToStaticMarkup(createElement(MarkdownContent, {
    text: 'Ready\n\n:codex-file-citation{path="/tmp/part',
    streaming: true,
    memorySources: [{ location: "MEMORY.md:3-5", note: "Build commands" }],
  }));
  expect(html).toContain("Ready");
  expect(html).not.toContain("codex-file-citation");
  expect(html).toContain("MEMORY.md:3-5");
  expect(html).toContain("Build commands");
});
