const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs/promises");
const path = require("node:path");
const engines = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function fixture(repo) {
  const git = (...args) => execFileSync("git", ["-C", repo, ...args]);
  await fs.mkdir(repo);
  git("init", "-q");
  const write = async (version) => {
    for (let i = 0; i < 348; i++) {
      const length = i === 6 ? 3004 : i === 0 || i === 347 ? 1800 : i % 3 ? 100 : 3;
      const lines = Array.from({ length }, (_, line) => {
        const n = i === 6 || line === 1 || line === length - 2 ? version : 0;
        if (i === 1 && line === 3) return "export const title = '" + "x".repeat(220) + "';";
        return "export const entry" + line + " = " + n + ";";
      });
      await fs.writeFile(path.join(repo, "file-" + String(i).padStart(3, "0") + ".ts"), lines.join("\n"));
    }
  };
  await write(1);
  git("add", ".");
  git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "Initial files");
  await write(2);
}

async function smoke() {
  const preview = await startTempPreview("soviff-large-diff-");
  const engine = process.env.REVIEW_BROWSER || "chromium";
  let browser;
  try {
    const repo = path.join(preview.dir, "large");
    await fixture(repo);
    const post = async (route, data) => {
      const response = await fetch(preview.url + "/api/" + route, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      if (!response.ok) throw new Error(await response.text());
      return response.json();
    };
    const project = await post("project/add", { path: repo });
    const [ws] = await post("workspaces/list", { projectId: project.id });
    const thread = await post("chat/create", { workspaceId: ws.id, title: "Workspace", provider: "fake" });
    await post("settings/set", {
      patch: { onboarding: { done: true }, uiLanguage: "en", editorAutoSave: false, gitFileDiffLayout: "unified", collapseUnchanged: false },
    });
    browser = await engines[engine].launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(15000);
    const errors = [];
    const reads = [];
    const sections = [];
    let breakdowns = 0;
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(() => {
      window.requestIdleCallback = (callback, options) =>
        window.setTimeout(() => callback({ didTimeout: true, timeRemaining: () => 0 }), options?.timeout ?? 20000);
      window.cancelIdleCallback = window.clearTimeout;
    });
    await page.route("**/editor.worker-*.js", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 750));
      await route.continue();
    });
    page.on("request", (request) => {
      if (request.url().endsWith("/api/diff/section")) sections.push(request.postDataJSON().path);
      if (request.url().endsWith("/api/fs/read")) reads.push(request.postDataJSON().path);
      if (request.url().endsWith("/api/git/numstat-breakdown")) breakdowns++;
    });
    await page.goto(preview.url + "/#screen=workspaces&ws=" + ws.id + "&tab=chat:" + thread.id);
    await page.getByRole("navigation", {name: "Workspace panels"}).getByLabel("Git", {exact: true}).click();
    const actions = page.getByRole("region", {name: "Changes", exact: true});
    await actions.locator(".rs-section").hover();
    await actions.getByRole("button", { name: "View all", exact: true }).click();
    const pane = page.locator(".combined-diff:visible");
    await pane.getByText("348 changed files", { exact: true }).waitFor();
    const scroll = pane.locator(".diff-scroll");
    const file = (name) => scroll.locator(".diff-section").filter({ hasText: name });
    const first = file("file-000.ts");
    const last = file("file-347.ts");
    await first.locator(".editor.modified .view-line").first().waitFor();
    await first.locator(".line-insert, .line-delete").first().waitFor({ state: "attached" });
    await page.waitForFunction(() => document.querySelector(".diff-section-body").clientHeight > 24000);
    assert.ok((await first.locator(".view-line").count()) < 400);
    assert.equal(await pane.locator(".diff-tree").count(), 0);
    assert.equal(await pane.getByRole("button", { name: "Toggle file tree" }).count(), 0);
    assert.ok(await scroll.evaluate(el => el.clientWidth >= el.parentElement.clientWidth - 20));
    assert.ok(sections.length <= 4, String(sections.length));
    assert.ok(!reads.includes("file-000.ts"));
    const box = await scroll.boundingBox();
    const x = box.x + box.width * 0.65;
    const y = box.y + box.height * 0.5;
    const second = file("file-001.ts");
    await second.locator(".diff-scroll-preview").waitFor();
    assert.equal(await second.locator(".monaco-diff-editor").count(), 0);
    assert.equal(await second.locator('.diff-preview-lines[data-change="add"]').count(), 2);
    assert.equal(await second.locator('.diff-preview-lines[data-change="remove"]').count(), 2);
    await second.getByRole("button", { name: "Collapse file-001.ts" }).evaluate((button) => button.click());
    await second.locator(".monaco-diff-editor").waitFor({ state: "detached" });
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.mouse.click(x, y);
    await page.keyboard.press("Control+Space");
    await first.locator(".suggest-widget").first().waitFor({ state: "attached" });
    await page.keyboard.press("Escape");
    await page.mouse.move(x, y);
    for (let i = 0; i < 6; i++) await page.mouse.wheel(0, 105);
    await page.waitForFunction(() => document.querySelector(".diff-scroll").scrollTop > 500);
    await scroll.evaluate((el) => { el.scrollTop = 8500; });
    await page.waitForFunction(() =>
      [...document.querySelectorAll(".diff-section .editor.modified .view-line")].some(
        (el) => /entry4[5-7][0-9]/.test(el.textContent),
      ),
    );
    const header = await first.locator(".diff-section-header").boundingBox();
    assert.ok(Math.abs(header.y - box.y) < 2);
    await page.mouse.click(x, y);
    await page.keyboard.press("Control+f");
    const search = first.locator(".find-widget.visible .input").first();
    await search.waitFor();
    await page.waitForFunction(() => {
      const el = document.querySelector(".find-widget.visible .input");
      const rect = el?.getBoundingClientRect();
      const header = el?.closest(".diff-section").querySelector(".diff-section-header").getBoundingClientRect();
      return rect && rect.top >= header.bottom && rect.top < header.bottom + 50;
    });
    await page.keyboard.press("Escape");
    await page.keyboard.press(process.platform === "darwin" ? "Meta+ArrowDown" : "Control+End");
    await page.waitForFunction(() => {
      const root = document.querySelector(".diff-scroll");
      const bottom = root.getBoundingClientRect().bottom;
      return [...root.querySelectorAll(".diff-section:first-child .editor.modified .view-line")].some(
        (line) => line.textContent.includes("entry1799") && line.getBoundingClientRect().bottom <= bottom + 1 &&
          line.getBoundingClientRect().top > bottom - 100,
      );
    });
    await page.keyboard.insertText("unsavedEdit");
    const save = first.getByRole("button", { name: "Save", exact: true });
    await save.waitFor();
    const gap = await scroll.evaluate(async (el) => {
      for (let i = 0; i <= 42; i++) {
        el.scrollTop = ((el.scrollHeight - el.clientHeight) * i) / 42;
        await new Promise(requestAnimationFrame);
      }
      let max = 0;
      for (let i = 0; i < 18; i++) {
        max = Math.max(max, el.scrollHeight - el.clientHeight - el.scrollTop);
        await new Promise(requestAnimationFrame);
      }
      return max;
    });
    assert.ok(gap <= 2, "Lost the last line by " + gap + "px");
    await last.locator(".editor.modified .view-line").filter({ hasText: "entry1799" }).waitFor();
    await page.waitForFunction(() => {
      const el = document.querySelector(".diff-scroll");
      return Math.abs(el.scrollHeight - el.clientHeight - el.scrollTop) <= 2;
    });
    assert.ok(sections.length < 45, String(sections.length));
    assert.ok((await scroll.locator(".view-line").count()) < 500);
    const count = sections.length;
    await page.evaluate((workspaceId) => {
      window.dispatchEvent(new CustomEvent("workspace-fs-changed", { detail: { workspaceId, paths: ["."] } }));
    }, ws.id);
    await page.waitForTimeout(500);
    assert.ok(sections.length - count < 5, String(sections.length - count));
    await scroll.evaluate((el) => { el.scrollTop = 0; });
    await first.locator(".editor.modified .view-line").filter({ hasText: "entry0" }).first().waitFor();
    await save.waitFor();
    assert.ok(!(await fs.readFile(path.join(repo, "file-000.ts"), "utf8")).includes("unsavedEdit"));
    const inlineEditor = await first.locator(".monaco-diff-editor").elementHandle();
    await pane.getByRole("button", { name: "Diff layout" }).click();
    await first.locator(".editor.original .view-line").first().waitFor();
    assert.ok(await inlineEditor.evaluate((el) => el.isConnected));
    await page.mouse.move(x, y);
    await page.mouse.wheel(0, 420);
    await page.waitForFunction(() => document.querySelector(".diff-scroll").scrollTop > 300);
    const git = page.locator(".scm-panel:visible");
    await git.getByRole("button", { name: "View as tree", exact: true }).click();
    const tree = git.locator(".scm-scroll");
    const jump = (name) => tree.getByRole("button", { name, exact: true }).click();
    await jump("file-001.ts");
    await second.locator(".editor.modified .view-line:visible").first().waitFor();
    await tree.locator('[data-current][data-file="file-001.ts"]').waitFor();
    await second.locator(".modified .line-insert").first().waitFor({ state: "attached" });
    const measuredHeight = await second.evaluate(el => el.offsetHeight);
    await page.waitForFunction(() => {
      const row = [...document.querySelectorAll(".diff-section")].find((item) =>
        item.querySelector("[data-diff-path]")?.textContent === "file-001.ts");
      const bar = row?.querySelector(".modified .scrollbar.horizontal");
      const slider = bar?.querySelector(".slider");
      return slider && slider.offsetWidth > 0 && slider.offsetWidth < bar.offsetWidth / 2;
    });
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await second.evaluate(el => el.offsetHeight), measuredHeight);
    assert.ok(Math.abs((await second.locator(".diff-section-header").boundingBox()).y - box.y) < 2);
    assert.equal(await page.locator('[data-file-diff]:visible').count(), 0);
    await jump("file-000.ts");
    await save.waitFor();
    await page.waitForFunction(() => document.querySelector(".diff-scroll").scrollTop === 0);
    const large = file("file-006.ts");
    await jump("file-006.ts");
    await large.getByRole("button", { name: /Load changes/ }).click();
    const code = large.locator(".editor.modified .view-line");
    await code.first().waitFor();
    await second.waitFor({ state: "detached" });
    await jump("file-000.ts");
    await large.waitFor({ state: "detached" });
    await save.waitFor();
    await second.locator(".diff-scroll-preview").waitFor();
    assert.equal(await second.evaluate(el => el.offsetHeight), measuredHeight);
    await jump("file-006.ts");
    await code.first().waitFor();
    await scroll.evaluate((el) => { el.scrollTop += 8500; });
    const middle = code.filter({ hasText: /entry4[5-7][0-9]/ }).first();
    await middle.waitFor();
    const position = await scroll.evaluate((el) => el.scrollTop);
    await page.locator('.workspace-tab[data-kind="agent-session"]').first().getByRole("tab").click();
    await pane.waitFor({ state: "hidden" });
    await page.locator('.workspace-tab[data-kind="diff"]').getByRole("tab").click();
    await middle.waitFor();
    assert.ok(Math.abs((await scroll.evaluate((el) => el.scrollTop)) - position) < 3);
    assert.ok((await tree.locator(".scm-file").count()) < 80);
    await tree.getByRole("button", { name: "file-006.ts", exact: true }).hover();
    await page.mouse.wheel(0, 100000);
    await tree.getByRole("button", { name: "file-347.ts", exact: true }).waitFor();
    assert.equal(breakdowns, 0);
    await page.getByRole("button", { name: "More source control actions" }).click();
    await page.getByRole("menuitemcheckbox", { name: "Git details" }).click();
    await page.getByLabel("Code breakdown", { exact: true }).waitFor();
    assert.ok(breakdowns > 0);
    await page.getByTestId("source-control-change-scope-trigger").click();
    await page.getByRole("menuitem", { name: "Open Git Graph" }).click();
    const graph = page.getByRole("region", { name: "Git Graph", exact: true });
    await graph.getByRole("button", { name: /Initial files/ }).click();
    const details = graph.locator("aside");
    await details.getByText("file-000.ts", { exact: true }).hover();
    assert.ok((await details.locator("button").count()) < 80);
    await page.mouse.wheel(0, 100000);
    await details.getByText("file-347.ts", { exact: true }).waitFor();
    assert.deepEqual(errors, []);
    console.log("348-file Git view, wheel, search, last line and refresh passed", engine, sections.length);
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
