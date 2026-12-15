const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const playwright = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { post } = require("./lib/workspace-smoke.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-quotas-ru-", process.env, { fixture: "demo" });
  let browser;
  try {
    browser = await playwright[process.env.REVIEW_BROWSER || "chromium"].launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: "ru", reducedMotion: "reduce" });
    page.setDefaultTimeout(7500);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    const shot = async name => {
      if (!process.env.REVIEW_SCREENSHOTS) return;
      await fs.mkdir(process.env.REVIEW_SCREENSHOTS, { recursive: true });
      await page.mouse.move(700, 55);
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ animations: "disabled", path: path.join(process.env.REVIEW_SCREENSHOTS, name + ".png") });
    };
    await page.route("**/api/agent/providers", async route => {
      const providers = await (await route.fetch()).json();
      const agy = providers.find(p => p.id === "antigravity");
      if (agy) agy.ready = true;
      else providers.push({ id: "antigravity", kind: "acp", name: "Antigravity", ready: true });
      await route.fulfill({ json: providers });
    });
    const windows = [300, 10080].flatMap((minutes, index) =>
      ["Gemini Models", "Claude and GPT models"].map((group, i) => {
        const windowName = index ? "Weekly Limit" : "Five Hour Limit";
        return {
          group, windowName, label: group + " · " + windowName,
          usedPercent: i ? 100 : index ? 73 : 99,
          windowDurationMins: minutes,
          resetsAt: Math.floor(Date.now() / 1000) + (index ? 180000 : 15000),
        };
      }));
    await page.route("**/api/usage/read", route => route.fulfill({ json: {
      windows: route.request().postDataJSON().provider === "antigravity" ? windows : [
        { usedPercent: 37, windowDurationMins: 300, resetsAt: Math.floor(Date.now() / 1000) + 5400 },
      ],
    } }));
    await post(preview.url, "settings/set", { patch: {
      uiLanguage: "ru", usageDetailed: true, usageRemaining: true, themeMode: "dark",
    } });
    await page.goto(preview.url);
    const bar = page.locator(".shell-status");
    const trigger = bar.locator("button.usage-roster-trigger");
    await trigger.locator('[data-provider="antigravity"]').waitFor();
    assert.ok((await trigger.boundingBox()).x < 20);
    await trigger.click();
    const menu = page.locator(".usage-menu");
    const rows = menu.getByRole("group", { name: /Antigravity/ });
    await rows.waitFor();
    const text = await rows.innerText();
    assert.doesNotMatch(text, /Five Hour|Weekly Limit|models| and /i);
    assert.match(text, /Gemini/);
    assert.match(text, /Claude.+GPT/);
    assert.match(text, /5 часов/i);
    assert.match(text, /недел/i);
    assert.ok((await menu.boundingBox()).x < 28);
    await shot("limits-ru");
    await menu.getByText("Настройки строки состояния", { exact: true }).click();
    await page.waitForFunction(() => {
      const section = document.querySelector(".settings-dialog #status-bar");
      const pane = section?.closest(".set-inner")?.parentElement;
      if (!pane) return false;
      const rect = pane.getBoundingClientRect();
      const top = section.getBoundingClientRect().top;
      return top >= rect.top - 1 && top < rect.bottom;
    });
    assert.equal(await page.locator("#status-bar.setting-revealed").count(), 0);
    await shot("settings-ru");
    await page.keyboard.press("Escape");
    await page.locator(".settings-dialog").waitFor({ state: "hidden" });
    assert.equal(await bar.locator(".resource-details-toggle").count(), 0);
    await trigger.click();
    await menu.getByRole("menuitem", { name: /Antigravity/ }).press("ArrowRight");
    const details = page.locator('[data-slot="dropdown-menu-sub-content"]').filter({hasText: "Antigravity"});
    await details.waitFor();
    assert.ok((await menu.boundingBox()).x < 28);
    assert.doesNotMatch(await details.innerText(), /Five Hour|Weekly Limit|models| and /i);
    await shot("details-ru");
    assert.deepEqual(errors, []);
    console.log("Russian quota labels, bottom left panel and settings navigation passed");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
