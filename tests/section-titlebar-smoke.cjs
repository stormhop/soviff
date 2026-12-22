const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const playwright = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { post } = require("./lib/workspace-smoke.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-section-titlebar-", process.env, { fixture: "demo" });
  let browser, page;
  const shot = async name => {
    if (!page || !process.env.REVIEW_SCREENSHOTS) return;
    await fs.mkdir(process.env.REVIEW_SCREENSHOTS, { recursive: true });
    await page.mouse.move(640, 450);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ animations: "disabled", path: path.join(process.env.REVIEW_SCREENSHOTS, name + ".png") });
  };
  try {
    browser = await playwright[process.env.REVIEW_BROWSER || "chromium"].launch();
    page = await browser.newPage({ viewport: { width: 1360, height: 840 }, locale: "ru", reducedMotion: "reduce" });
    page.setDefaultTimeout(7500);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "platform", { value: "MacIntel" });
      Object.defineProperty(window, "webkit", { value: { messageHandlers: { external: {} } }, configurable: true });
    });
    await page.route("**/wails/runtime.js", route => route.fulfill({ contentType: "application/javascript", body: "" }));
    await post(preview.url, "settings/set", { patch: { uiLanguage: "ru", agentDashboard: true, themeMode: "dark" } });
    const toggle = page.locator(".shell-titlebar button").first();
    const check = async (selector, folded, top = 0) => {
      const row = page.locator(selector + " .section-header");
      await row.waitFor();
      const bounds = await row.boundingBox();
      assert.equal(bounds.y, top, selector);
      assert.equal(bounds.height, 44, selector);
      assert.equal(await page.locator(".shell-header").count(), 0);
      assert.ok(await row.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      const bar = await page.locator(".workspace-titlebar").boundingBox();
      const start = await row.locator(":scope > div").first().boundingBox();
      assert.ok(start.x >= bar.x + bar.width, JSON.stringify({ selector, bar, start }));
      if (folded) assert.equal(bar.width, 105);
      assert.equal(await row.evaluate(el => getComputedStyle(el).getPropertyValue("--wails-draggable").trim()), "drag");
      await toggle.click({ trial: true });
    };
    for (const [screen, selector] of [
      ["tasks", ".tasks-page"], ["activity", ".activity-page"], ["agents", ".agents-page"],
      ["dashboard", ".agent-dashboard"], ["workspace-board", ".workspace-board"],
    ]) {
      await page.goto(preview.url + "/#screen=" + screen);
      await check(selector, false);
      if (screen === "tasks") {
        await page.locator(".resource-pin").click();
        await page.locator(".shell-status").waitFor({ state: "hidden" });
        await page.locator(".section-header .status-restore").click();
        await page.locator(".shell-status").waitFor();
      }
      await shot(screen);
      await toggle.click();
      await page.setViewportSize({ width: 940, height: 620 });
      await check(selector, true);
      await shot(screen + "-folded");
      await toggle.click();
      await page.setViewportSize({ width: 1360, height: 840 });
    }
    await page.goto(preview.url + "/#screen=workspaces&ws=pagination&tab=chat:search");
    const tabs = page.locator(".workspace-tab-bar").first();
    await tabs.waitFor();
    assert.equal((await tabs.boundingBox()).y, 0);
    await page.locator(".ws-tools .lucide-layout-dashboard").click();
    await check(".workspace-board", false, 44);
    assert.equal((await tabs.boundingBox()).y, 0);
    const toolbar = await page.locator(".workspace-board [data-rail-page-toolbar]").boundingBox();
    assert.equal(toolbar.y, 88);
    await shot("board-over-chat");
    await tabs.locator('[role="tab"]').first().click();
    await page.locator(".workspace-board").waitFor({ state: "hidden" });
    assert.equal(await page.locator(".workspace-path").count(), 0);
    await shot("chat");
    await page.locator(".ws-tools .lucide-layout-dashboard").click();
    await check(".workspace-board", false, 44);
    await toggle.click();
    await page.locator(".workspace-board").waitFor({ state: "hidden" });
    await page.locator(".workspace-tab-bar .workspace-path").waitFor();
    assert.deepEqual(errors, []);
    console.log("Section title bars, collapsed macOS controls, status restore and board over chat passed");
  } catch (error) {
    await shot("failure");
    throw error;
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
