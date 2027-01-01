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
      const notes = await fs.readFile(path.resolve("apps/desktop/frontend/src/features/app-update/whats-new", `${version}.${language}.md`), "utf8");
      assert.equal(await dialog.locator(".release-notes h3").count(), notes.match(/^### /gm).length);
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
      await context.unrouteAll();
      await context.route("**/api/app/info", (route) => route.fulfill({ json: { os: "darwin", arch: "arm64", version, packaged: true } }));
      await context.route("**/api/app/update/check", (route) => route.fulfill({ json: { info: {
        version: "9.9.9", releaseNotes: "### Fixed\n\n- English note", localizedNotes: { ru: "### Исправлено\n\n- Русская заметка" },
        publishedAt: "", downloadUrl: "", assetName: "", sha256: "", signatureUrl: "", manualInstallUrl: "",
      } } }));
      await page.reload();
      await page.locator(".app-update-banner").getByRole("button", { name: language === "ru" ? "Подробнее" : "Learn more", exact: true }).click();
      const updates = page.locator("#release-notes");
      await updates.getByText(language === "ru" ? "Русская заметка" : "English note").waitFor();
      assert.equal(await page.locator(".app-update-banner").count(), 0);
      await page.waitForFunction(() => {
        const box = document.querySelector("#release-notes .release-notes")?.getBoundingClientRect();
        return box && box.top > 0 && box.bottom <= innerHeight;
      });
      const entry = page.locator('.set-nav [data-settings-section="updates"]');
      assert.equal(await entry.getAttribute("aria-current"), "page");
      await entry.getByRole("img", { name: language === "ru" ? "Доступно обновление" : "Update available" }).waitFor();
      const visible = await entry.evaluate((item) => {
        const row = item.getBoundingClientRect();
        const list = item.closest("nav").getBoundingClientRect();
        return row.top >= list.top && row.bottom <= list.bottom;
      });
      assert.ok(visible, "the menu scrolls to the section opened from the banner");
      if (shots) await page.screenshot({ path: path.join(shots, language + "-updates.png"), animations: "disabled" });
      await page.locator("#what-s-new").getByRole("button").click();
      await dialog.locator(".release-notes h3").first().waitFor();
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
      await updates.waitFor();
      await page.evaluate(() => localStorage.setItem("soviff:whats-new", "0.0.1"));
      await page.close();

      await context.unroute("**/api/app/update/check");
      await context.route("**/api/app/update/check", (route) => route.fulfill({ json: { info: null } }));
      await context.route("**/api/ports/list", (route) => route.fulfill({ json: [{ pid: "42", command: "node", port: 5173, workspace: true }] }));
      await context.route("**/api/ports/stop", (route) => route.fulfill({ json: true }));
      const updated = await context.newPage();
      updated.setDefaultTimeout(8000);
      updated.on("pageerror", (error) => errors.push(error.message));
      await updated.goto(preview.url);
      await updated.getByRole("dialog", { name: title }).waitFor();
      await updated.waitForURL(/#screen=workspaces/);
      assert.equal(await updated.locator(".settings-layout").count(), 0);
      await updated.keyboard.press("Escape");
      await updated.getByRole("button", { name: /^(Ports|Порты)/ }).click();
      await updated.locator('[data-port="5173"]').hover();
      await updated.getByRole("button", { name: language === "ru" ? "Остановить процесс" : "Stop Process", exact: true }).click();
      await updated.getByText(language === "ru" ? "Процесс на порту 5173 остановлен" : "Process on port 5173 stopped").waitFor();
      if (shots) await updated.screenshot({ path: path.join(shots, language + "-port.png"), animations: "disabled" });
      await context.close();
      assert.deepEqual(errors, []);
    }
    console.log("What's new, the update banner, release notes and port messages passed");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch((error) => { console.error(error); process.exitCode = 1; });
