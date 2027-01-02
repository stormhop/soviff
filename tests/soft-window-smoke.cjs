const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { connectSpaces, switchSpace } = require("./lib/task-navigation.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-soft-window-", process.env, { fixture: "demo" });
  let browser;
  try {
    browser = await (process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium).launch();
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 }, reducedMotion: "no-preference" });
    page.setDefaultTimeout(7500);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const shots = process.env.SMOKE_SHOTS;
    const shot = async name => {
      if (!shots) return;
      await fs.mkdir(shots, { recursive: true });
      await page.screenshot({ path: path.join(shots, name + ".png") });
    };
    const settings = await page.request.post(preview.url + "/api/settings/set", {
      data: { patch: { onboarding: { done: true }, uiLanguage: "en", themeMode: "dark", darkTheme: "graphite" } },
    });
    assert.ok(settings.ok());
    await connectSpaces(preview.url, { GitHub: "hub", GitLab: "lab", Jira: "site" }, [{ id: "study", name: "Study", icon: "study", color: "blue" }]);
    await page.addInitScript(() => {
      localStorage.setItem("hk-sidebar-w", "220");
      window.movement = [];
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (frames, options) {
        const animation = animate.call(this, frames, options);
        const host = this.parentElement;
        if (this.matches(".ws-catalog")) {
          window.movement.push(["sidebar", options.duration, frames[0].transform]);
        } else if (this.matches(".moving-pill")) {
          window.movement.push([host.className, options.duration, frames[0].transform]);
        } else if (host?.matches(".ws-scroll, [data-row]")) {
          window.movement.push([host.className || "row", options.duration, frames[0].transform ?? frames[0].translate]);
        }
        return animation;
      };
    });
    await page.route("**/api/activity/summary", async route => {
      const response = await route.fetch();
      const summary = await response.json();
      const waiting = ["ask-a", "ask-b"].map(id => ({
        id: "question:" + id, kind: "question", threadId: id, workspaceId: "pagination", title: "Choose an option", body: "Which branch should I use?",
      }));
      await route.fulfill({ response, json: { ...summary, waiting } });
    });
    await page.route("**/api/threads/list", async route => {
      const response = await route.fetch();
      const result = await response.json();
      for (const id of ["ask-a", "ask-b"]) {
        result.threads.push({ ...result.threads[0], id, workspaceId: "pagination", status: "paused", title: id, archived: false });
      }
      result.threads.push({ ...result.threads[0], id: "free", repo: "", worktree: "", workspaceId: "", status: "idle", title: "Quick question", archived: false });
      await route.fulfill({ response, json: result });
    });
    await page.goto(preview.url + "/#screen=workspaces&ws=pagination&tab=chat:search");
    await page.locator('html[data-theme="graphite"] .ws-waiting-more').waitFor();
    const nav = page.locator(".ws-nav");
    await nav.locator("button").nth(4).waitFor();
    await page.waitForTimeout(300);
    assert.equal((await nav.boundingBox()).width, 220);
    assert.equal((await nav.boundingBox()).height, 44);
    const buttons = await nav.locator("button").evaluateAll(nodes => nodes.map(node => {
      const { left, right, height } = node.getBoundingClientRect();
      return { left, right, height, label: node.getAttribute("aria-label") };
    }));
    assert.equal(buttons.length, 5);
    buttons.forEach(({ left, right, height, label }, i) => {
      assert.ok(label && height === 34 && right <= 220 && left >= (buttons[i - 1]?.right || 0), JSON.stringify(buttons));
    });
    const read = () => page.evaluate(() => window.movement.splice(0));
    const tab = id => page.locator('[data-tab-id="' + id + '"] [role=tab]');
    const heading = page.locator('.ws-projects-heading button[aria-expanded]').first();
    await tab("file").waitFor();
    await page.waitForTimeout(300);
    await shot("graphite");
    if (shots) await page.locator(".shell-status").screenshot({ path: path.join(shots, "status-icons.png") });
    assert.deepEqual(await read(), []);
    const toggle = page.locator(".shell-sidebar-toggle").first();
    await toggle.click();
    await nav.waitFor({ state: "detached" });
    await toggle.click();
    await nav.waitFor();
    await page.waitForTimeout(250);
    assert.deepEqual((await read()).filter(([name]) => name === "sidebar"), [["sidebar", 160, "translateX(-12px)"]]);
    const waiting = page.locator(".ws-waiting-main");
    const firstProject = page.locator(".ws-project-title").first();
    await waiting.press("ArrowDown");
    assert.ok(await firstProject.evaluate(el => document.activeElement === el));
    await firstProject.press("ArrowUp");
    assert.ok(await waiting.evaluate(el => document.activeElement === el));
    await tab("file").click();
    const moving = await read();
    assert.ok(moving.some(([name, time, from]) => name.includes("workspace-tab-strip") && time === 220 && from.includes("translate")), JSON.stringify(moving));
    await page.waitForTimeout(280);
    assert.equal(await page.locator("[data-pill-target]").count(), 0);
    await page.setViewportSize({ width: 940, height: 700 });
    await page.waitForTimeout(100);
    assert.deepEqual(await read(), []);
    await heading.click();
    assert.ok((await read()).some(([, time, from]) => time === 180 && from));
    const freeChat = page.locator(".projectless-row > button").first();
    await waiting.press("ArrowDown");
    assert.ok(await freeChat.evaluate(el => document.activeElement === el));
    await freeChat.press("ArrowUp");
    assert.ok(await waiting.evaluate(el => document.activeElement === el));
    await heading.click();
    await page.waitForTimeout(230);
    await read();
    await page.locator(".ws-waiting-more").click();
    await page.locator(".inbox-tabs [aria-pressed=true]").filter({ hasText: "Waiting for you" }).waitFor();
    await shot("waiting");
    await nav.locator('[aria-current="page"]').click();
    await tab("file").waitFor();
    await switchSpace(page, "Study");
    await page.locator(".ws-space-switcher").getByText("Study").waitFor();
    const slide = await read();
    assert.ok(slide.some(([name, time, from]) => name.includes("ws-scroll") && time === 220 && from === "translateX(18px)"), JSON.stringify(slide));
    await page.emulateMedia({ reducedMotion: "reduce" });
    await switchSpace(page, "My space");
    await heading.waitFor();
    await heading.click();
    await heading.click();
    await page.goto(preview.url + "/#screen=workspaces&ws=pagination&tab=chat:search");
    await tab("chat:search").waitFor();
    await tab("file").click();
    await page.waitForTimeout(200);
    assert.deepEqual(await read(), []);
    await page.route("**/api/projects/list", async route => {
      const response = await route.fetch();
      const projects = await response.json();
      const tasks = ["Fix pagination", "Improve search", "Update the docs", "Add keyboard shortcuts"].map((displayName, i) => ({
        ...projects[0], id: "task-" + i, path: projects[0].path + "-task-" + i, displayName, task: {},
      }));
      await route.fulfill({ response, json: projects.concat(tasks) });
    });
    await page.reload();
    const taskToggle = page.locator('[data-row="tasks-more"] button');
    await taskToggle.waitFor();
    assert.equal(await taskToggle.innerText(), "More 1");
    assert.equal(await page.locator(".ws-task-row").count(), 3);
    await taskToggle.click();
    assert.equal(await taskToggle.getAttribute("aria-expanded"), "true");
    assert.equal(await taskToggle.innerText(), "Show less");
    assert.equal(await page.locator(".ws-task-row").count(), 4);
    await page.locator(".monaco-editor .view-line").first().waitFor();
    await shot("expanded-tasks");
    await taskToggle.click();
    assert.equal(await taskToggle.getAttribute("aria-expanded"), "false");
    assert.equal(await page.locator(".ws-task-row").count(), 3);
    assert.deepEqual(errors, []);
    console.log("Graphite, 220px dock, waiting filter, moving selection, folding, space switch, resize and reduced motion passed");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch(error => { console.error(error); process.exitCode = 1; });
