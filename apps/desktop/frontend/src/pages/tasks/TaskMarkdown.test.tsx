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
