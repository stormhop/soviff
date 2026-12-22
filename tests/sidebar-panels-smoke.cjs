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
    assert.equal((await set({ onboarding: { done: true }, uiLanguage: "en", themeMode: "dark" })).sidebarLayout, "list");
    assert.equal((await set({ sidebarLayout: "unknown" })).sidebarLayout, "list");
    await page.goto(preview.url);
    const side = page.locator(".ws-sidebar");
    const button = (name) => side.getByRole("button", { name, exact: true });
    await button("Projects").waitFor();
    assert.equal(await side.locator(".ws-rail").count(), 0);
    await shot("list");

    await page.goto(preview.url + "/#screen=settings&sec=appearance");
    await page.getByRole("radio", { name: "Panels", exact: true }).click();
    await shot("setting");
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "detached" });
    await page.reload();
    const rail = side.locator(".ws-rail");
    await rail.waitFor();
    const railButton = (name) => rail.getByRole("button", { name, exact: true });
    await shot("projects");

    await railButton("Chats").click();
    const chats = side.locator("[data-panel-chat]");
    await chats.first().waitFor();
    const total = await chats.count();
    await shot("chats");
    const title = await chats.first().locator(".ws-panel-chat-text > span").innerText();
    await side.getByLabel("Search chats").fill(title);
    assert.ok(await chats.count() <= total && await chats.count() > 0);
    await chats.first().click();
    await side.locator("[data-panel-chat][aria-current]").waitFor();
    await side.getByLabel("Search chats").press("Escape");
    assert.equal(await chats.count(), total);

    await railButton("Activity").click();
    await side.getByText("Activity inbox", { exact: true }).waitFor();
    assert.equal(await side.getByRole("button", { name: "Back to projects" }).count(), 0);
    await shot("activity");
    await page.reload();
    await side.getByText("Activity inbox", { exact: true }).waitFor();

    await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
    await side.locator(".ws-catalog").waitFor({ state: "detached" });
    const box = await page.locator(".col-side").boundingBox();
    assert.equal(box.width, 44);
    await shot("folded");
    await page.addStyleTag({ content: '.hk-window[data-os] { --titlebar-inset: 72px; }' });
    const clearsWindowButtons = async (locator) => assert.ok((await locator.boundingBox()).x >= 105);
    await clearsWindowButtons(page.locator(".shell-header button").first());
    await railButton("Tasks").click();
    assert.equal(await railButton("Tasks").getAttribute("aria-current"), "page");
    const heading = page.locator(".section-header h1, .section-header h2").first();
    await heading.waitFor();
    await clearsWindowButtons(heading);
    await shot("folded-tasks");
    await railButton("Projects").click();
    await side.locator(".ws-catalog").waitFor();

    await set({ uiLanguage: "ru", themeMode: "light" });
    await page.setViewportSize({ width: 900, height: 560 });
    await page.reload();
    await rail.waitFor();
    await rail.getByRole("button", { name: "Чаты", exact: true }).click();
    await chats.first().waitFor();
    const overflow = await side.evaluate((el) => el.scrollWidth - el.clientWidth);
    assert.ok(overflow <= 0, "sidebar overflows by " + overflow);
    await shot("chats-ru-light-small");
    assert.deepEqual(errors, []);
    console.log("Sidebar panels, chat search and folded strip passed");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
