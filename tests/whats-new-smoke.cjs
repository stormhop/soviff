const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { version } = require("../apps/desktop/frontend/package.json");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-whats-new-", process.env, { fixture: "demo" });
  const shots = process.env.REVIEW_SCREENSHOTS;
  let browser;
  try {
    if (shots) await fs.mkdir(shots, { recursive: true });
    browser = await chromium.launch();
    for (const [language, theme, title, done, width, height] of [
      ["en", "light", "What's new in Soviff " + version, "Got it", 1280, 800],
      ["ru", "dark", "Что нового в Soviff " + version, "Понятно", 940, 620],
    ]) {
      const context = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce" });
      const page = await context.newPage();
      page.setDefaultTimeout(8000);
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      const saved = await page.request.post(preview.url + "/api/settings/set", {
        data: { patch: { onboarding: { step: 0, done: true, completed: [] }, uiLanguage: language, themeMode: theme } },
      });
      assert.ok(saved.ok());
      await context.route("**/api/app/info", (route) => route.fulfill({ json: { os: "darwin", arch: "arm64", version, packaged: true } }));
      await context.route("**/api/app/update/check", (route) => route.fulfill({ json: { info: null } }));
      await page.goto(preview.url);
      const dialog = page.getByRole("dialog", { name: title });
      await dialog.locator(".release-notes h3").first().waitFor();
      assert.equal(await dialog.locator(".release-notes h3").count(), 3);
      const box = await dialog.boundingBox();
      assert.ok(box.y >= 0 && box.y + box.height <= height);
      if (shots) await page.screenshot({ path: path.join(shots, language + ".png"), animations: "disabled" });
      await dialog.getByRole("button", { name: done, exact: true }).click();
      await dialog.waitFor({ state: "detached" });
      await page.reload();
      await page.locator(".shell-status").waitFor();
      await page.waitForTimeout(800);
      assert.equal(await dialog.count(), 0);
      await page.getByRole("button", { name: version }).click();
      await page.getByRole("menuitem", { name: /What's new|Что нового/ }).click();
      await dialog.waitFor();
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
      assert.deepEqual(errors, []);
      await context.close();
    }
    console.log("What's new opens once after an update and from the Beta menu");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch((error) => { console.error(error); process.exitCode = 1; });
