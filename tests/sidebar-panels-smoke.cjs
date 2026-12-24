const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-panels-", process.env, { fixture: "demo" });
  const shots = process.env.SMOKE_SHOTS;
  let browser;
  try {
    browser = await (process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium).launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(7000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const shot = async (name) => {
      if (!shots) return;
      await fs.mkdir(shots, { recursive: true });
      await page.screenshot({ path: path.join(shots, name + ".png") });
    };
    const set = async (patch) => {
      const response = await page.request.post(preview.url + "/api/settings/set", { data: { patch } });
      assert.ok(response.ok(), await response.text());
      return response.json();
    };
    await set({ onboarding: { done: true }, uiLanguage: "en", themeMode: "dark" });
    await page.goto(preview.url);
    const side = page.locator(".ws-sidebar");
    const rail = side.locator(".ws-rail");
    await rail.waitFor();
    const railButton = (name) => rail.getByRole("button", { name, exact: true });
    await shot("projects");

    assert.equal(await railButton("Chats").count(), 0);
    assert.equal(await railButton("Workspace board").count(), 0);
    const edge = async (name) => (await railButton(name).boundingBox()).y;
    assert.equal(await edge("Settings") - await edge("Activity"), 36);
    assert.ok(await edge("Activity") - await edge("Tasks") > 200);
    const width = async () => (await page.locator(".col-side").boundingBox()).width;
    const catalog = side.locator(".ws-catalog");
    const open = await width();
    for (const [name, selector] of [["Tasks", ".tasks-page"]]) {
      await railButton(name).click();
      await page.locator(selector).first().waitFor();
      assert.equal(await railButton(name).getAttribute("aria-current"), "page");
      assert.equal(await catalog.count(), 0, name);
      assert.equal(await width(), 44, name);
      assert.equal(await page.getByRole("button", { name: "Toggle sidebar", exact: true }).count(), 0, name);
      await page.keyboard.press("ControlOrMeta+b");
      assert.equal(await catalog.count(), 0, name);
      await shot("page-" + name.toLowerCase());
    }
    await railButton("Activity").click();
    await side.getByText("Activity inbox", { exact: true }).waitFor();
    assert.equal(await side.locator(".ws-projects-heading").count(), 0);
    await shot("page-activity");
    await railButton("Activity").click();
    await catalog.waitFor({ state: "detached" });
    assert.equal(await railButton("Agents").count(), 0);
    assert.equal(await railButton("Skills").count(), 0);
    await railButton("Projects").click();
    await side.locator(".ws-projects-heading").waitFor();
    assert.equal(await width(), open);

    await railButton("Activity").click();
    await side.getByText("Activity inbox", { exact: true }).waitFor();
    await shot("activity");
    await page.reload();
    await side.getByText("Activity inbox", { exact: true }).waitFor();

    await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
    await side.locator(".ws-catalog").waitFor({ state: "detached" });
    const box = await page.locator(".col-side").boundingBox();
    assert.equal(box.width, 44);
    await shot("folded");
    await page.addStyleTag({ content: '.hk-window[data-os] { --titlebar-inset: 72px; }' });
    const clearsWindowButtons = async (locator) => assert.ok((await locator.boundingBox()).x >= 108);
    await clearsWindowButtons(page.locator(".workspace-home").first());
    await railButton("Tasks").click();
    assert.equal(await railButton("Tasks").getAttribute("aria-current"), "page");
    const heading = page.locator(".section-header h1, .section-header h2").first();
    await heading.waitFor();
    await clearsWindowButtons(heading);
    await shot("folded-tasks");
    await railButton("Projects").click();
    await side.locator(".ws-projects-heading").waitFor();

    await set({ uiLanguage: "ru", themeMode: "light" });
    await page.setViewportSize({ width: 900, height: 560 });
    await page.reload();
    await rail.waitFor();
    await rail.getByRole("button", { name: "Активность", exact: true }).click();
    await side.getByText("Входящие", { exact: true }).waitFor();
    const overflow = await side.evaluate((el) => el.scrollWidth - el.clientWidth);
    assert.ok(overflow <= 0, "sidebar overflows by " + overflow);
    await shot("activity-ru-light-small");
    assert.deepEqual(errors, []);
    console.log("Sidebar panels, full-width pages and folded strip passed");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
