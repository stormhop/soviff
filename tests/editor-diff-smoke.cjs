const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const engines = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-editor09-");
  let browser;
  try {
    const repo = path.join(preview.dir, "manual");
    const git = (...args) => execFileSync("git", ["-C", repo, ...args]);
    execFileSync("git", ["init", "-q", repo]);
    const readme = path.join(repo, "Guide.md");
    await fs.writeFile(
      readme,
      "# Workspace guide\n\nReview the changes before publishing.\n\n## Checklist\n\n- Inspect the patch\n- Run the tests\n",
    );
    await fs.mkdir(path.join(repo, "src"));
    const policySource = (count) =>
      [
        "export type RetryPolicy = {",
        "  attempts: number;",
        "  backoffMs: number;",
        "};",
        "",
        "export const retries = " + count + ";",
        "",
        "export function makePolicy(): RetryPolicy {",
        "  return { attempts: retries, backoffMs: 250 };",
        "}",
        "",
      ].join("\n");
    for (let i = 0; i < 299; i++)
      await fs.writeFile(
        path.join(repo, "src", `task-${String(i).padStart(3, "0")}.ts`),
        policySource(1),
      );
    await fs.writeFile(
      path.join(repo, "data.csv"),
      'Name,Count\n"Alpha, beta",7\nGamma,9\n',
    );
    await fs.writeFile(
      path.join(repo, "flow.mmd"),
      "flowchart LR\n  A[Read] --> B[Review]\n",
    );
    await fs.writeFile(
      path.join(repo, "logo.svg"),
      '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="32"><rect width="64" height="32" fill="#287999"/></svg>',
    );
    const pageCount = 40;
    const fontObjectId = 3 + pageCount * 2;
    const pageRefs = Array.from({ length: pageCount }, (_, index) => 3 + index * 2);
    const objects = [
      "<< /Type /Catalog /Pages 2 0 R >>",
      `<< /Type /Pages /Kids [${pageRefs.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageCount} >>`,
    ];
    for (let index = 0; index < pageCount; index++) {
      const contentId = pageRefs[index] + 1;
      const content = `BT /F1 20 Tf 40 200 Td (PDF page ${index + 1}) Tj ET`;
      objects.push(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 400] /Contents ${contentId} 0 R /Resources << /Font << /F1 ${fontObjectId} 0 R >> >> >>`,
        `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
      );
    }
    objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
    let pdf = "%PDF-1.4\n";
    const offsets = ["0000000000 65535 f "];
    objects.forEach((value, i) => {
      offsets.push(String(pdf.length).padStart(10, "0") + " 00000 n ");
      pdf += i + 1 + " 0 obj\n" + value + "\nendobj\n";
    });
    const xref = pdf.length;
    pdf +=
      `xref\n0 ${objects.length + 1}\n` +
      offsets.join("\n") +
      `\ntrailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n` +
      xref +
      "\n%%EOF";
    await fs.writeFile(path.join(repo, "brief.pdf"), pdf);
    git("add", ".");
    git(
      "-c",
      "user.name=Review",
      "-c",
      "user.email=review@example.test",
      "commit",
      "-qm",
      "Initial files",
    );
    for (let i = 0; i < 299; i++)
      await fs.writeFile(
        path.join(repo, "src", `task-${String(i).padStart(3, "0")}.ts`),
        policySource(3),
      );
    const post = async (route, data) => {
      const response = await fetch(preview.url + "/api/" + route, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      const text = await response.text();
      assert.equal(response.status, 200, text);
      return JSON.parse(text);
    };
    const fake = path.join(preview.dir, "fakeagent");
    execFileSync("go", ["build", "-o", fake, "./cmd/fakeagent"], {
      cwd: "apps/desktop",
    });
    await post("agent/configure", {
      agent: {
        providers: [
          {
            id: "fake",
            kind: "fake",
            binary: fake,
            name: "Review agent",
            model: "test-model",
          },
        ],
      },
    });
    const project = await post("project/add", { path: repo });
    const [ws] = await post("workspaces/list", { projectId: project.id });
    const thread = await post("chat/create", {
      workspaceId: ws.id,
      title: "Review workspace",
      provider: "fake",
    });
    const tabs = [
      ["source", "editor", "Guide.md"],
      ["changes", "diff", "diff:working"],
      ...["data.csv", "flow.mmd", "logo.svg", "brief.pdf"].map((name) => [
        name,
        "editor",
        name,
      ]),
    ].map(([id, contentType, entityId]) => ({
      id,
      contentType,
      entityId,
      worktreeId: ws.id,
      groupId: "main",
      createdAt: Date.now(),
      label: id === "changes" ? "Working changes" : entityId,
      sortOrder: 0,
    }));
    await post("workspace/layout/set", {
      workspaceId: ws.id,
      layout: {
        tabs,
        root: { type: "leaf", groupId: "main" },
        groups: [
          {
            id: "main",
            worktreeId: ws.id,
            activeTabId: "source",
            tabOrder: tabs.map((t) => t.id),
          },
        ],
        activeGroupId: "main",
      },
    });
    browser = await engines[process.env.ENGINE || "chromium"].launch();
    const page = await browser.newPage({
      locale: "en-US",
      viewport: { width: 1440, height: 900 },
    });
    await page.addInitScript(() => {
      window.__workspaceFsEvents = [];
      window.addEventListener("workspace-fs-changed", (event) => window.__workspaceFsEvents.push(event.detail));
    });
    page.setDefaultTimeout(18000);
    const pageErrors = [];
    page.on("pageerror", async (e) => {
      if (
        e.message !==
        "ResizeObserver loop completed with undelivered notifications."
      )
        pageErrors.push(e.message);
      console.error(
        "Page error",
        e.message,
        e.stack,
        await page.locator("[role=tab][aria-selected=true]").allTextContents(),
      );
    });
    await page.goto(
      preview.url + "/#screen=workspaces&ws=" + ws.id + "&tab=source",
    );
    const editor = page.locator(".file-editor:visible"),
      toolbar = editor.locator(".editor-toolbar").first();
    async function shot(name) {
      if (!process.env.REVIEW_SCREENSHOTS) return;
      for (const [width, height] of [
        [1440, 900],
        [1180, 800],
      ]) {
        await page.setViewportSize({ width, height });
        for (const theme of ["dark", "light"]) {
          await page.evaluate((t) => {
            document.documentElement.classList.toggle("dark", t === "dark");
            document.documentElement.dataset.theme = t;
          }, theme);
          await page.waitForTimeout(100);
          await page.screenshot({
            path: path.join(
              process.env.REVIEW_SCREENSHOTS,
              name + "-" + theme + "-" + width + ".png",
            ),
            animations: "disabled",
          });
        }
      }
      await page.setViewportSize({ width: 1440, height: 900 });
    }
    await editor.locator(".tiptap").waitFor();
    for (const [name, selector] of [
      ["data.csv", "[role=cell]"],
      ["flow.mmd", "img"],
      ["logo.svg", "img"],
      ["brief.pdf", "canvas"],
    ]) {
      await page.getByRole("tab", { name, exact: true }).click();
      await editor.locator(selector).first().waitFor();
      if (name === "data.csv") {
        await editor.getByLabel("Search rows").fill("Gamma");
        await editor.getByText("Gamma", { exact: true }).waitFor();
        assert.equal(
          await editor.getByText("Alpha, beta", { exact: true }).count(),
          0,
        );
      }
      if (name === "brief.pdf") {
        const viewer = editor.locator(".pdf-viewer-scroll");
        await viewer.locator('[data-page-number="1"] .textLayer').getByText("PDF page 1", { exact: true }).waitFor({ state: "attached" });
        const scroll = await viewer.evaluate(async (el) => {
          const pages = Array.from(el.querySelectorAll(".page")).slice(8);
          const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
          const start = performance.now();
          let progress = 0;
          let during = 0;
          while (progress < 1) {
            await frame();
            progress = Math.min(1, (performance.now() - start) / 1200);
            el.scrollTop = progress * (el.scrollHeight - el.clientHeight);
            if (progress > 0.3 && progress < 0.95 && pages.some(page =>
              page.querySelector("canvas") && page.querySelector(".textLayer")?.textContent
            )) during++;
          }
          return { during, stop: performance.now() };
        });
        const last = viewer.locator(`[data-page-number="${pageCount}"]`);
        await last.locator(".textLayer").getByText(`PDF page ${pageCount}`, { exact: true }).waitFor({ state: "attached" });
        const lastPageTextMs = await page.evaluate(stop => performance.now() - stop, scroll.stop);
        console.log({ pdfPages: pageCount, lastPageTextMs, framesWithNewText: scroll.during });
        assert.ok(scroll.during > 0, "PDF text rendering stalled throughout fast scrolling");
        const layers = await viewer.evaluate((el) => {
          const pages = Array.from(el.querySelectorAll(".page"));
          return {
            count: pages.filter((page) => getComputedStyle(page, "::before").willChange === "transform").length,
            last: getComputedStyle(pages.at(-1), "::before").backgroundColor,
            paper: getComputedStyle(pages.at(-1).querySelector(".canvasWrapper")).backgroundColor,
          };
        });
        assert.equal(layers.last, layers.paper, "The page in view has no paper layer after fast scrolling");
        assert.ok(layers.count <= 17, `Too many PDF page layers: ${layers.count}`);
        await page.waitForFunction(
          () => {
            const viewer = document.querySelector(".file-editor .pdf-viewer-scroll");
            const canvas = viewer?.querySelector(".page[data-loaded] canvas");
            return canvas && canvas.width > 450 &&
              Math.abs(canvas.width / canvas.height - 1.5) < 0.01 &&
              Math.abs(viewer.clientWidth - canvas.clientWidth) <= 8;
          },
        );
        const zoom = editor.getByRole("button", { name: "Zoom in", exact: true });
        for (let i = 0; i < 6 && await zoom.isEnabled(); i++) await zoom.click();
        await viewer.evaluate((el) => { el.scrollTop = 0; });
        await viewer.locator('[data-page-number="1"] canvas + canvas').waitFor();
        await editor.getByRole("button", { name: "Fit to width", exact: true }).click();
      }
      if (selector === "img")
        assert.ok(
          await editor
            .locator("img")
            .evaluate((img) => img.complete && img.naturalWidth > 0),
        );
    }
    const rich = editor.locator(".tiptap");
    for (let i = 0; i < (browser.browserType().name() === "webkit" ? 8 : 1); i++) {
      if (i > 0) {
        await page.getByRole("tab", { name: "brief.pdf", exact: true }).click();
        await editor.locator(".pdf-viewer-scroll .page[data-loaded] .textLayer").first().waitFor({ state: "attached" });
      }
      await page.getByRole("tab", { name: "Guide.md", exact: true }).click();
      await rich.locator("h1").dblclick();
    }
    await editor.getByLabel("Add review note").click();
    await editor.getByLabel("Review note", { exact: true }).fill("Clarify the workspace guide.");
    await editor.getByRole("button", { name: "Save note" }).click();
    await editor.getByText("Clarify the workspace guide.").waitFor();
    const [richNote] = await post("diff/comments", { workspaceId: ws.id, entityId: "diff:working" });
    assert.equal(richNote.text, "# Workspace guide");
    assert.equal(richNote.start, 1);
    await rich.locator(".rich-note").filter({hasText: "Workspace guide"}).first().waitFor();
    await rich.getByText("Review the changes before publishing.", {exact: true}).click();
    await page.keyboard.press("Meta+ArrowRight");
    await page.keyboard.press("Enter");
    await editor.getByLabel("Insert table").click();
    const cell = rich.locator("td").first();
    await cell.click();
    await page.keyboard.type("Release checklist");
    const table = rich.locator("table");
    await editor.getByRole("toolbar", { name: "Table actions" }).getByRole("button", { name: "Insert row below" }).click();
    assert.equal(await table.locator("tr").count(), 4);
    await toolbar.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForFunction(() => !document.querySelector('.editor-header [aria-label="Save"]'));
    assert.match(await fs.readFile(readme, "utf8"), /\|[^\n]*Release checklist[^\n]*\|/);
    await page.reload();
    await rich.locator("td").filter({hasText: "Release checklist"}).waitFor();
    assert.equal(await rich.locator("table tr").count(), 4);
    await editor.getByRole("button", {name: "Review notes (1)"}).click();
    await editor.getByText("Clarify the workspace guide.").waitFor();
    await shot("markdown-rich");
    await toolbar.getByRole("button", { name: "Preview" }).click();
    await editor.getByRole("heading", { name: "Workspace guide" }).waitFor();
    await editor.locator(".markdown-preview td").filter({hasText: "Release checklist"}).waitFor();
    await shot("markdown-preview");
    await toolbar.getByRole("button", { name: "Source" }).click();
    await editor.locator(".view-lines").waitFor();
    await shot("markdown-source");
    const input = editor.locator(".monaco-editor").first();
    await input.click();
    await page.keyboard.press("Control+End");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Draft review");
    await toolbar.getByRole("button", { name: "Save", exact: true }).waitFor();
    assert.doesNotMatch(await fs.readFile(readme, "utf8"), /Draft review/);
    await fs.appendFile(readme, "\nExternal update\n");
    await editor.getByText("File changed on disk").waitFor();
    await shot("external-change");
    await editor.getByRole("button", { name: "Keep mine" }).click();
    await toolbar.getByRole("button", { name: "Save", exact: true }).click();
    await post("settings/set", {
      patch: { editorAutoSave: true, editorAutoSaveDelayMs: 150 },
    });
    await input.click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type(" autosaved");
    for (
      let i = 0;
      i < 60 && !(await fs.readFile(readme, "utf8")).includes("autosaved");
      i++
    )
      await page.waitForTimeout(150);
    assert.match(await fs.readFile(readme, "utf8"), /autosaved/);
    await page.getByRole("tab", { name: "Working changes" }).click();
    const diff = page.locator(".combined-diff:visible");
    const right = page.getByRole("complementary", { name: "Right sidebar" });
    if (!(await right.isVisible())) await page.getByLabel("Toggle right sidebar").click();
    await diff.getByText("300 changed files", { exact: true }).waitFor();
    await diff.locator(".monaco-diff-editor").first().waitFor();
    const measurement = await diff
      .locator(".diff-scroll")
      .evaluate(async (el) => {
        let max = el.querySelectorAll(".monaco-diff-editor").length;
        const start = performance.now();
        for (let i = 1; i <= 30; i++) {
          el.scrollTop = (el.scrollHeight * i) / 30;
          await new Promise((r) =>
            requestAnimationFrame(() => requestAnimationFrame(r)),
          );
          max = Math.max(
            max,
            el.querySelectorAll(".monaco-diff-editor").length,
          );
        }
        const deadline = performance.now() + 2000;
        while (
          !el.innerText.includes("src/task-298.ts") &&
          performance.now() < deadline
        ) {
          el.scrollTop = el.scrollHeight;
          await new Promise((resolve) => requestAnimationFrame(resolve));
          max = Math.max(
            max,
            el.querySelectorAll(".monaco-diff-editor").length,
          );
        }
        return {
          max,
          elapsedMs: performance.now() - start,
          last: el.innerText.slice(-400),
        };
      });
    assert.ok(
      measurement.max > 0 && measurement.max <= 6,
      JSON.stringify(measurement),
    );
    assert.match(measurement.last, /task-298/);
    console.log(measurement);
    await diff
      .locator(".diff-section")
      .filter({ hasText: "src/task-298.ts" })
      .locator(".modified .view-lines")
      .last()
      .waitFor();
    assert.equal(await diff.locator(".diff-tree").count(), 0);
    if (!(await right.locator(".scm-panel").isVisible())) await right.getByRole("button", { name: "Git", exact: true }).click();
    await right.getByRole("button", { name: "View as tree", exact: true }).click();
    const listing = right.locator(".scm-scroll");
    await listing.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    const lastChange = right.locator('.scm-file[data-file="src/task-298.ts"] .rs-path');
    await lastChange.click();
    await right.locator('.scm-file[data-current][data-file="src/task-298.ts"]').waitFor();
    await listing.evaluate((el) => { el.scrollTop = 0; });
    const firstChange = right.locator('.scm-file[data-file="src/task-000.ts"] .rs-path');
    await firstChange.click();
    const file = diff
      .locator(".diff-section")
      .filter({ has: page.getByText("src/task-000.ts", { exact: true }) });
    await file.locator(".modified .view-line").first().waitFor();
    await right.locator('.scm-file[data-current][data-file="src/task-000.ts"]').waitFor();
    await page.setViewportSize({ width: 1180, height: 800 });
    await right.waitFor();
    assert.equal(await diff.locator(".diff-tree").count(), 0);
    await diff.getByRole("button", { name: "Diff layout" }).getByText("Side by Side").waitFor();
    const code = file.locator(".modified .view-line").filter({ hasText: "export const retries = 3;" });
    await code.waitFor();
    let readable = false;
    for (let attempt = 0; attempt < 10 && !readable; attempt++) {
      try {
        readable = await code.evaluate(line => {
          const pane = line.closest(".overflow-guard");
          if (!pane) return false;
          const range = document.createRange();
          range.selectNodeContents(line);
          const text = range.getBoundingClientRect();
          const bounds = pane.getBoundingClientRect();
          return text.left >= bounds.left && text.right <= bounds.right;
        });
      } catch {}
      if (!readable) await page.waitForTimeout(50);
    }
    assert.ok(readable, "The complete changed line should fit inside the inline editor");
    const header = await file.locator(".diff-section-header").evaluate(el => ({
      width: el.clientWidth, content: el.scrollWidth, height: el.clientHeight,
    }));
    assert.ok(header.height <= 34 && header.content <= header.width, JSON.stringify(header));
    await page.setViewportSize({ width: 1440, height: 900 });
    await firstChange.waitFor();
    await file.getByRole("button", { name: "Open file" }).click();
    await editor.locator(".view-lines").waitFor();
    await shot("editor");
    await page.getByRole("tab", { name: "Working changes" }).click();
    await firstChange.click();
    await file.getByRole("button", { name: "Hunks" }).click();
    await file.getByText("Stage hunk 1", { exact: true }).click();
    await file.getByRole("button", { name: "Unstage file" }).waitFor();
    assert.match(git("diff", "--cached").toString(), /retries = 3/);
    await file.getByRole("button", { name: "Unstage file" }).click();
    await file
      .getByRole("button", { name: "Stage file", exact: true })
      .waitFor();
    assert.equal(git("diff", "--cached", "--name-only").toString().trim(), "");
    await file.getByRole("button", { name: "Hunks" }).click();
    assert.deepEqual(await file.getByRole("alert").allTextContents(), []);
    await file.locator(".modified .line-insert").first().waitFor();
    await shot("side-by-side");
    await file
      .locator(".modified .view-line")
      .filter({ hasText: "export const retries = 3;" })
      .getByText("export", { exact: true })
      .last()
      .click();
    const changedLine = file.locator(".modified .view-line").filter({ hasText: "export const retries = 3;" }).last();
    const lineBounds = await changedLine.boundingBox();
    const glyphs = file.locator(".modified .glyph-margin").last();
    const glyphBounds = await glyphs.boundingBox();
    await page.mouse.click(glyphBounds.x + glyphBounds.width / 2, lineBounds.y + lineBounds.height / 2);
    await file.getByLabel("Review note", { exact: true }).fill("Keep retries configurable.");
    await file.getByLabel("Review note", { exact: true }).press("Enter");
    await file.getByText("Keep retries configurable.").waitFor();
    await shot("note");
    if (await diff.getByRole("button", {name: "Diff layout"}).innerText() === "Inline") await diff.getByRole("button", {name: "Diff layout"}).click();
    await shot("inline");
    const fsEventCount = await page.evaluate(() => window.__workspaceFsEvents.length);
    const sectionRefresh = page.waitForResponse((response) => response.url().endsWith("/api/diff/section") && response.request().postDataJSON()?.path === "src/task-000.ts");
    await fs.writeFile(
      path.join(repo, "src/task-000.ts"),
      "const policy = true;\nexport const retries = 3;\n",
    );
    await page.waitForFunction((count) => window.__workspaceFsEvents?.slice(count).some((event) => event.paths?.includes("src/task-000.ts")), fsEventCount);
    const refreshedSection = await sectionRefresh.then((response) => response.json());
    assert.equal(refreshedSection.modified.content, "const policy = true;\nexport const retries = 3;\n");
    const reanchored = await post("diff/comments", { workspaceId: ws.id, entityId: "diff:working" });
    const updatedNote = reanchored.find((comment) => comment.path === "src/task-000.ts");
    assert.equal(updatedNote?.start, 2);
    assert.equal(updatedNote?.end, 2);
    assert.equal(updatedNote?.outdated, false);
    await diff.locator(".diff-scroll").evaluate((element) => { element.scrollTop = 0; });
    await file.locator(".diff-section-header").waitFor();
    await file.locator(`[data-note-id="${updatedNote.id}"] b`).getByText("Line 2", { exact: true }).waitFor();
    await page.setViewportSize({ width: 1180, height: 800 });
    const dimensions = await diff.locator(".combined-toolbar").evaluate(el => ({
      width: el.clientWidth, content: el.scrollWidth, height: el.clientHeight
    }));
    assert.ok(dimensions.height <= 38 && dimensions.content <= dimensions.width, JSON.stringify(dimensions));
    await page.setViewportSize({ width: 1440, height: 900 });
    await diff.getByLabel("Send notes to").click();
    await page.getByRole("menuitem", { name: "Review workspace", exact: true }).click();
    let result;
    for (let i = 0; i < 80; i++) {
      result = await post("thread/get", { id: thread.id });
      if (result.turns?.some((t) => t.status === "completed")) break;
      await page.waitForTimeout(250);
    }
    assert.ok(result.turns.some((t) => t.status === "completed"));
    assert.ok(JSON.stringify(result.items).includes("review_comments"));
    assert.ok(JSON.stringify(result.items).includes("Clarify the workspace guide."));
    assert.ok(
      JSON.stringify(result.items).includes("Keep retries configurable."),
    );
    assert.equal(
      (
        await post("diff/comments", {
          workspaceId: ws.id,
          entityId: "diff:working",
        })
      )[0].status,
      "sent",
    );
    assert.deepEqual(pageErrors, []);
  } finally {
    await browser?.close();
    await preview.close();
  }
}
smoke().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
