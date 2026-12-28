import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TooltipProvider } from "../../shared/ui/tooltip";
import { TaskMarkdown } from "./TaskMarkdown";

function render(content: string, compactLinks = false) {
  return renderToStaticMarkup(
    <TooltipProvider>
      <TaskMarkdown
        content={content}
        compactLinks={compactLinks}
        url="https://github.example/org/project/issues/42"
      />
    </TooltipProvider>,
  );
}

describe("Issue markdown", () => {
  it("renders template sections, lists and code without interpreting the code as markup", () => {
    const html = render(
      [
        "### Test steps",
        "",
        "1. Run `scripts.log(1)`",
        "",
        "~~~js",
        "const value = '<tag>'",
        "~~~",
        "",
        "- [x] Tested",
      ].join("\n"),
    );
    expect(html).toContain("<h3>Test steps</h3>");
    expect(html).toContain("<ol>");
    expect(html).toContain("<code>scripts.log(1)</code>");
    expect(html).toContain("JavaScript");
    expect(html).toContain("&lt;tag&gt;");
    expect(html).toContain('role="checkbox"');
    expect(html).toContain('aria-checked="true"');
  });

  it("keeps the rest of the issue visible after an empty code fence", () => {
    expect(render("~~~js\n~~~\n\n### Next steps")).toContain("<h3>Next steps</h3>");
  });

  it("keeps link targets and explicit titles while shortening bare review URLs", () => {
    const link = "https://git.example/group/service/-/merge_requests/18";
    const html = render(link + " https://github.com/org/web/pull/42 [design](" + link + ")", true);
    expect(html).toContain('href="' + link + '"');
    expect(html).toContain(">service !18</a>");
    expect(html).toContain(">web #42</a>");
    expect(html).toContain(">design</a>");
    expect(render(link)).toContain(">" + link + "</a>");
  });

  it("resolves attachments on the original host and ignores local file links and embedded HTML", () => {
    const html = render(
      "[archive](/uploads/project.zip) [file](file:///tmp/task)\n\n<iframe src='https://example.test'></iframe>",
    );
    expect(html).toContain('href="https://github.example/uploads/project.zip"');
    expect(html).not.toContain("file://");
    expect(html).not.toContain("iframe");
  });
});

it("preserves nested review summaries, badges, warnings and inline code safely", () => {
  const html = render([
    "<!-- hidden bot state -->",
    '<details open><summary>🟠 Major · 1</summary>',
    '1. [Check focus](#discussion_r7)',
    '   <details><summary>Architecture context</summary>',
    '   **Keyboard** details',
    '   </details>',
    '</details>',
    '<img src="https://example.test/score.png" width="140" onerror="bad()">',
    "",
    '> [!WARNING]',
    '> Some tools failed.',
    "",
    '`<details>`',
    "",
    '<script>bad()</script><a href="javascript:bad()">bad link</a>',
  ].join("\n"));
  expect(html.match(/<details/g)).toHaveLength(2);
  expect(html).toContain('data-severity="major"');
  expect(html).toContain("Architecture context");
  expect(html).toContain('href="https://github.example/org/project/issues/42#discussion_r7"');
  expect(html).toContain('data-alert="WARNING"');
  expect(html).toContain("<strong>Keyboard</strong>");
  expect(html).toContain('width="140"');
  expect(html).toContain("<code>&lt;details&gt;</code>");
  expect(html).not.toMatch(/hidden bot state|javascript:|onerror|bad\(\)|<script/);
});

it("keeps quoted bot findings inside both disclosure levels and styles the image label locally", () => {
  const html = render([
    "> [!WARNING]",
    "> Tools failed",
    ">",
    "> <details open>",
    "> <summary>ESLint</summary>",
    "> <dl><dd>",
    ">",
    "> <details>",
    '> <summary><sub><picture><img src="https://storage.googleapis.com/coderabbit_public_assets/minor.svg" alt="Minor"></picture></sub> · File</summary>',
    ">",
    "> **Reason**",
    ">",
    "> Error: Unsupported tool",
    ">     at Object.<anonymous> (tools/test.ts:42:1)",
    ">     at run (tools/main.ts:1:1)",
    ">",
    "> </details>",
    "> </dd></dl>",
    "> </details>",
  ].join("\n"));
  expect(html).toMatch(/<details>[^]*<summary>ESLint<\/summary>[^]*<details>[^]*<strong>Reason<\/strong>[^]*<\/details>[^]*<\/details>/);
  expect(html).toContain('data-severity="minor"');
  expect(html).toContain("Error: Unsupported tool\n    at Object.&lt;anonymous&gt; (tools/test.ts:42:1)\n    at run (tools/main.ts:1:1)");
  expect(html).not.toContain("storage.googleapis.com");
  expect(html).not.toContain("<details open");
});
