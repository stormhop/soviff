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
    const check = async (selector) => {
      const row = page.locator(selector + " .section-header");
      await row.waitFor();
      const bounds = await row.boundingBox();
      assert.equal(bounds.y, 8, selector);
      assert.equal(bounds.height, 44, selector);
      const sheet = await page.locator(".col-main").boundingBox();
      assert.equal((await page.locator(".col-side").boundingBox()).width, 0);
      assert.equal(sheet.x, 8);
      assert.equal(sheet.x + sheet.width, page.viewportSize().width - 8);
      assert.equal(sheet.y, 8);
      assert.equal(await page.locator(".shell-header").count(), 0);
      assert.ok(await row.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      assert.equal(await row.evaluate(el => getComputedStyle(el).borderBottomWidth), "0px");
      assert.equal(await row.evaluate(el => getComputedStyle(el).getPropertyValue("--wails-draggable").trim()), "drag");
      const bar = await page.locator(".workspace-titlebar").boundingBox();
      const start = await row.locator(":scope > .shell-history").boundingBox();
      assert.ok(start.x >= bar.x + bar.width, JSON.stringify({ selector, bar, start }));
      assert.equal(bar.width, 124);
      assert.equal(bar.height, 52);
      assert.equal(bar.x, 0);
      const buttons = await page.locator(".shell-titlebar button").evaluateAll(items => items.map(el => el.getBoundingClientRect().toJSON()));
      assert.equal(buttons.length, 1);
      assert.equal(await row.locator(".shell-history button").count(), 2);
      assert.ok((await row.locator("h1").boundingBox()).x >= start.x + start.width);
      assert.ok(buttons.every(item => item.left >= 80 && item.right <= bar.x + bar.width), JSON.stringify(buttons));
      assert.equal(await page.locator(".col-side").evaluate(el => getComputedStyle(el).borderRightWidth), "0px");
      assert.equal(await page.locator(".shell-status").evaluate(el => getComputedStyle(el).borderTopWidth), "0px");
    };
    for (const [screen, selector] of [
      ["tasks", ".tasks-page"],
    ]) {
      await page.goto(preview.url + "/#screen=" + screen);
      await page.locator(".ws-projects-heading").waitFor();
      await page.locator(".shell-titlebar button:has(.lucide-panel-left)").click();
      await page.locator(".ws-catalog").waitFor({ state: "detached" });
      await check(selector);
      assert.equal(await page.locator(".workspace-titlebar .shell-titlebar").evaluate(el => getComputedStyle(el).backgroundColor), "rgba(0, 0, 0, 0)");
      await page.locator(".shell-status").waitFor();
      await shot(screen);
      await page.setViewportSize({ width: 940, height: 620 });
      await check(selector);
      await shot(screen + "-narrow");
      await page.setViewportSize({ width: 1360, height: 840 });
    }
    await page.goto(preview.url + "/#screen=workspaces&ws=pagination&tab=chat:search");
    const tabs = page.locator(".workspace-tab-bar").first();
    await tabs.waitFor();
    assert.equal((await tabs.boundingBox()).y, 8);
    await page.locator(".shell-titlebar button:has(.lucide-panel-left)").click();
    await page.locator(".ws-projects-heading").waitFor();
    assert.equal(await page.locator(".workspace-path").count(), 0);
    await shot("chat");
    await page.locator(".shell-titlebar button:has(.lucide-panel-left)").click();
    await page.locator(".workspace-tab-bar .workspace-path").waitFor();
    assert.equal((await page.locator(".workspace-titlebar").boundingBox()).width, 124);
    assert.deepEqual(errors, []);
    console.log("Section title bars, page history buttons, collapsed macOS controls and permanent status bar passed");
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
