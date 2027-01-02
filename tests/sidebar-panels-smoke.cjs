const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { connectSpaces } = require("./lib/task-navigation.cjs");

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
    await connectSpaces(preview.url, { Jira: "missing", GitLab: "cli" });
    await page.goto(preview.url);
    const side = page.locator(".ws-sidebar");
    const rail = side;
    await rail.waitFor();
    const railButton = (name) => rail.getByRole("button", { name, exact: true });
    await shot("projects");

    assert.equal(await side.locator('[data-section="chats"]').count(), 1);
    assert.equal(await railButton("Workspace board").count(), 0);
    await page.evaluate(() => document.fonts.ready);
    const space = await side.locator(".ws-space-switcher").evaluate((button) => {
      const range = document.createRange();
      range.selectNodeContents(button.querySelector(".truncate"));
      const text = range.getBoundingClientRect();
      const icon = button.querySelector("svg").getBoundingClientRect();
      const chevron = button.querySelector(".ws-space-chevron").getBoundingClientRect();
      const box = button.getBoundingClientRect();
      return {
        left: icon.left - box.left,
        gap: text.left - icon.right,
        inset: box.right - chevron.right,
      };
    });
    assert.ok(space.left >= 3 && space.left <= 8);
    assert.ok(Math.abs(space.gap - 6) <= 1, "Space icon and name gap: " + space.gap);
    assert.ok(space.inset >= 4);
    assert.equal((await side.locator(".workspace-titlebar .ws-search").boundingBox()).height, 28);
    const dock = side.locator(".ws-nav");
    const settings = await railButton("Settings").boundingBox();
    assert.equal((await dock.boundingBox()).height, 44);
    assert.equal(settings.height, 34);
    assert.equal(settings.y, (await railButton("Activity inbox").boundingBox()).y);
    assert.ok(Math.abs(settings.width - (await railButton("GitLab").boundingBox()).width) <= 1);
    assert.ok(await railButton("Activity inbox").isVisible());
    const scroll = side.locator(".ws-scroll");
    for (const section of ["tasks", "projects", "chats"])
      assert.equal(await side.locator('[data-section="' + section + '"]').count(), 1);
    assert.ok(await scroll.count());
    const width = async () => (await page.locator(".col-side").boundingBox()).width;
    const catalog = side.locator(".ws-catalog");
    const projects = side.locator(".ws-projects-heading");
    const toggle = page.getByRole("button", { name: "Toggle sidebar", exact: true });
    const open = await width();
    await railButton("Jira").click();
    await page.locator(".tasks-page").first().waitFor();
    assert.equal(await railButton("Jira").getAttribute("aria-current"), "page");
    await railButton("GitLab").hover();
    const activeService = await railButton("Jira").boundingBox();
    const nextService = await railButton("GitLab").boundingBox();
    assert.equal(nextService.y, activeService.y);
    assert.ok(await projects.isVisible());
    assert.equal(await width(), open);
    assert.equal(await side.locator("[data-worktree-card-active]").count(), 0);
    await shot("page-tasks");
    await scroll.locator("[data-sidebar-chat]").first().click();
    await page.locator(".tasks-page").first().waitFor({ state: "detached" });
    await page.locator(".workspace-tab-bar").first().waitFor();
    assert.equal(await railButton("Jira").getAttribute("aria-current"), null);

    await railButton("Jira").click();
    await railButton("Activity inbox").click();
    await page.locator(".inbox-screen").waitFor();
    assert.ok(await projects.isVisible());
    await shot("page-activity");
    await page.locator(".inbox-screen").getByRole("button", { name: "Close", exact: true }).click();
    await page.locator(".tasks-page").waitFor();
    await projects.waitFor();
    await page.keyboard.press("ControlOrMeta+b");
    await catalog.waitFor({ state: "detached" });
    assert.equal(await width(), 0);
    await page.addStyleTag({ content: '.hk-window[data-os] { --titlebar-inset: 80px; }' });
    const heading = page.locator(".section-header h1, .section-header h2").first();
    assert.ok((await heading.boundingBox()).x >= 198);
    await shot("folded-tasks");
    await page.locator(".section-header").getByRole("button", { name: "Go back", exact: true }).click();
    await page.locator(".workspace-home").first().waitFor();
    assert.ok((await page.locator(".workspace-home").first().boundingBox()).x >= 193);
    assert.ok(await page.locator(".workspace-path").first().isVisible());
    await shot("folded");
    await toggle.click();
    await projects.waitFor();

    await railButton("Activity inbox").click();
    await page.locator(".inbox-screen").waitFor();
    assert.equal(await page.locator(".workspace-path").count(), 0);
    await shot("activity");
    await page.reload();
    await page.locator(".inbox-screen").waitFor();

    await set({ uiLanguage: "ru", themeMode: "light" });
    await page.setViewportSize({ width: 900, height: 560 });
    await page.reload();
    await rail.waitFor();
    await page.locator(".inbox-screen").waitFor();
    const overflow = await side.evaluate((el) => el.scrollWidth - el.clientWidth);
    assert.ok(overflow <= 0, "sidebar overflows by " + overflow);
    await shot("activity-ru-light-small");
    await rail.getByRole("button", { name: "Входящие", exact: true }).click();
    await side.locator(".ws-projects-heading").waitFor();
    await shot("projects-ru-light-small");
    assert.deepEqual(errors, []);
    console.log("Sidebar rows, tasks page and hidden sidebar passed");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
