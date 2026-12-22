const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const playwright = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-syntax-");
  const browser = await playwright[process.env.REVIEW_BROWSER || "webkit"].launch();
  try {
    const repo = path.join(preview.dir, "repo");
    execFileSync("git", ["init", "-q", "-b", "main", repo]);
    const source = Array.from({ length: 4000 }, (_, i) => `export const value${i}: string = format(${i});`).join("\n") + "\n";
    await fs.writeFile(path.join(repo, "values.ts"), source);
    await fs.writeFile(path.join(repo, "notes.txt"), "Plain text\n");
    const post = async (route, data) => {
      const response = await fetch(preview.url + "/api/" + route, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
      const text = await response.text();
      assert.equal(response.status, 200, text);
      return JSON.parse(text);
    };
    const project = await post("project/add", { path: repo });
    const [ws] = await post("workspaces/list", { projectId: project.id });
    await post("settings/set", { patch: { uiLanguage: "en", themeMode: "dark", darkTheme: "dark", editorAutoSave: false } });
    const tabs = ["notes.txt", "values.ts"].map((file, index) => ({ id: file, contentType: "editor", entityId: file, worktreeId: ws.id, groupId: "main", createdAt: Date.now(), label: file, sortOrder: index }));
    await post("workspace/layout/set", { workspaceId: ws.id, layout: { tabs, root: { type: "leaf", groupId: "main" }, groups: [{ id: "main", worktreeId: ws.id, activeTabId: "notes.txt", tabOrder: tabs.map((tab) => tab.id) }], activeGroupId: "main" } });
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale: "en-US" });
    page.setDefaultTimeout(20000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(preview.url + "/#screen=workspaces&ws=" + ws.id + "&tab=notes.txt");
    await page.locator(".monaco-editor .view-line").first().waitFor();
    await page.waitForTimeout(1500);
    await page.evaluate(() => {
      window.syntaxFrames = [];
      const sample = () => {
        const lines = [...document.querySelectorAll(".monaco-editor .view-line")]
          .map((line) => [...line.querySelectorAll("span span")].find((span) => span.textContent.trim() === "export"))
          .filter((span) => span?.checkVisibility());
        if (lines.length) window.syntaxFrames.push({ at: performance.now(), lines: lines.length, waiting: lines.filter((span) => getComputedStyle(span).color !== "rgb(197, 134, 192)").length });
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
    const summary = () => page.evaluate(() => {
      const frames = window.syntaxFrames.splice(0);
      const last = frames.findLastIndex((frame) => frame.waiting);
      const lines = frames.reduce((sum, frame) => sum + frame.lines, 0);
      return {
        frames: frames.length,
        settledMs: last < 0 ? 0 : Math.round((frames[last + 1] ?? frames.at(-1)).at - frames[0].at),
        waiting: Math.round((frames.reduce((sum, frame) => sum + frame.waiting, 0) / lines) * 1000) / 1000,
        settled: frames.at(-1).waiting === 0,
      };
    });
    await page.locator(".workspace-tab").filter({ hasText: "values.ts" }).click();
    await page.waitForFunction(() => window.syntaxFrames.length > 5);
    await page.waitForTimeout(1500);
    const opened = await summary();
    await page.mouse.move(640, 400);
    for (let step = 0; step < 90; step++) {
      await page.mouse.wheel(0, 600);
      await page.waitForTimeout(12);
    }
    const scrolled = await summary();
    console.log(JSON.stringify({ opened, scrolled }));
    if (process.env.MEASURE_ONLY) return;
    assert.ok(opened.settled && opened.settledMs < 700, "Opening a file waited for syntax colors: " + JSON.stringify(opened));
    assert.ok(scrolled.waiting < 0.02, "Scrolling showed unfinished syntax colors: " + JSON.stringify(scrolled));
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await preview.close();
  }
}

smoke().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
