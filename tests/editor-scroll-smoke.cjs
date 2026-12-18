const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { pathToFileURL } = require("node:url");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function run() {
  const root = path.resolve("apps/desktop/frontend");
  const vite = require.resolve("vite", { paths: [root] });
  const { createServer } = await import(pathToFileURL(vite).href);
  const preview = await startTempPreview("soviff-editor-scroll-");
  const isWebKit = process.env.REVIEW_BROWSER === "webkit";
  const shots = process.env.REVIEW_SCREENSHOTS;
  let server, browser;
  try {
    const repo = path.join(preview.dir, "repo");
    const files = [
      ["short.ts", 120],
      ["long.ts", 50000],
    ];
    execFileSync("git", ["init", "-qb", "main", repo]);
    for (const [file, count] of files) {
      const prefix = path.basename(file, ".ts");
      const lines = Array.from({ length: count }, (_, i) => `export const ${prefix}${i} = ${i};`);
      await fs.writeFile(path.join(repo, file), lines.join("\n"));
    }
    server = await createServer({
      root,
      cacheDir: path.join(preview.dir, "vite-cache"),
      server: { host: "127.0.0.1", port: 0, watch: null, proxy: { "/api": { target: preview.url } } },
    });
    await server.listen();
    browser = await (isWebKit ? webkit : chromium).launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: "en-US" });
    const post = async (route, data) => {
      const r = await page.request.post(preview.url + "/api/" + route, { data });
      assert.ok(r.ok(), await r.text());
      return r.json();
    };
    await post("settings/set", { patch: { onboarding: { done: true }, uiLanguage: "en" } });
    const project = await post("project/add", { path: repo });
    const [ws] = await post("workspaces/list", { projectId: project.id });
    const tabs = files.map(([name], sortOrder) => ({
      id: name,
      contentType: "editor",
      entityId: name,
      worktreeId: ws.id,
      groupId: "main",
      createdAt: Date.now(),
      label: name,
      sortOrder,
    }));
    await post("workspace/layout/set", {
      workspaceId: ws.id,
      layout: {
        tabs,
        root: { type: "leaf", groupId: "main" },
        groups: [{ id: "main", worktreeId: ws.id, activeTabId: tabs[0].id, tabOrder: tabs.map((t) => t.id) }],
        activeGroupId: "main",
      },
    });
    await page.goto(server.resolvedUrls.local[0] + `#screen=workspaces&ws=${ws.id}&tab=short.ts`);
    for (const [file, count] of files) {
      await page.getByRole("tab", { name: file, exact: true }).click();
      const editor = page.locator(".editor-surface .monaco-editor:visible");
      await editor.locator(".view-line").first().waitFor();
      await page.waitForTimeout(500);
      const result = await editor.evaluate(async (host, webkit) => {
        const { monaco } = await import("/src/widgets/editor/monaco.ts");
        const instance = monaco.editor.getEditors().find((ed) => ed.getDomNode() === host);
        const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
        const surface = host.querySelector(".view-lines");
        const samples = [];
        const wheel = (pixels) => {
          const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: pixels, view: window });
          Object.defineProperty(event, "wheelDeltaY", { value: -pixels * 3 });
          surface.dispatchEvent(event);
        };
        const position = () => instance.getScrollTop();
        const burst = async () => {
          await frame();
          const start = performance.now();
          const top = position();
          wheel(20);
          const firstStep = position() - top;
          await new Promise((resolve) => setTimeout(resolve, 55));
          const gap = performance.now() - start;
          const previous = position();
          wheel(40);
          const momentumStep = position() - previous;
          const after = position();
          for (let i = 0; i < 38; i++) {
            await frame();
            samples.push(performance.now());
            wheel(13 + (i % 4));
          }
          await frame();
          const progress = position() - after;
          await new Promise((resolve) => setTimeout(resolve, 150));
          const fastSteps = [];
          for (const delta of [53, 75, 80, -40, -19]) {
            const previous = position();
            wheel(delta);
            fastSteps.push(position() - previous);
            await frame();
          }
          return { firstStep, gap, momentumStep, progress, fastSteps };
        };
        const gesture = webkit ? await burst() : null;
        const intervals = samples
          .slice(1)
          .map((t, i) => t - samples[i])
          .sort((a, b) => a - b);
        return {
          lines: instance.getModel().getLineCount(),
          gesture,
          p95FrameMs: intervals[Math.floor(intervals.length * 0.95)],
        };
      }, isWebKit);
      console.log(file, result);
      assert.equal(result.lines, count);
      if (isWebKit) {
        assert.equal(result.gesture.firstStep, 25);
        if (result.gesture.gap < 100) assert.equal(result.gesture.momentumStep, 50);
        assert.ok(result.gesture.progress > 500);
        assert.deepEqual(result.gesture.fastSteps, [67, 94, 100, -50, -24]);
      }
      const top = () => editor.locator(".lines-content").evaluate((node) => parseFloat(node.style.top));
      const before = await top();
      await editor.hover();
      await page.mouse.wheel(0, 120);
      await page.waitForTimeout(250);
      assert.ok((await top()) < before);
      if (shots) {
        await fs.mkdir(shots, { recursive: true });
        await page.screenshot({ path: path.join(shots, file + ".png") });
      }
    }
  } finally {
    await browser?.close();
    await server?.close();
    await preview.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
