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

    assert.equal(await railButton("Chats").count(), 1, "chats are a list, not a rail icon");
    assert.equal(await railButton("Workspace board").count(), 0);
    await page.evaluate(() => document.fonts.ready);
    const space = await side.locator(".ws-space-switcher").evaluate((button) => {
      const range = document.createRange();
      range.selectNodeContents(button.querySelector("span"));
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
    assert.equal(space.left, 8);
    assert.ok(Math.abs(space.gap - 6) <= 1, "Space icon and name gap: " + space.gap);
    assert.equal(space.inset, 8);
    const left = async (locator) => Math.round((await locator.boundingBox()).x);
    const rows = [side.locator(".ws-search"), railButton("Jira"), railButton("GitLab")];
    for (const row of rows) {
      assert.equal(await left(row.locator("svg")), 16);
      assert.equal(await left(row.locator("span").first()), 38);
      assert.equal((await row.boundingBox()).height, 28);
    }
    const footer = side.locator(".ws-footer");
    const bell = await footer.locator(".inbox-signal").boundingBox();
    const settings = await railButton("Settings").boundingBox();
    assert.equal((await footer.boundingBox()).height, 33);
    assert.equal(bell.height, 28);
    assert.equal(settings.height, 28);
    assert.equal(bell.y, settings.y);
    assert.ok(Math.abs(bell.width - settings.width) <= 1);
    assert.ok(bell.x + bell.width < settings.x);
    assert.ok(await railButton("Activity inbox").isVisible());
    const lists = side.locator(".ws-lists");
    assert.ok((await lists.boundingBox()).y < (await side.locator(".ws-projects-heading").boundingBox()).y);
    const baselines = await lists.locator("small").evaluateAll((counts) =>
      counts.map((count) => {
        const bottom = (element) => {
          const probe = document.createElement("i");
          probe.style.cssText = "display:inline-block;width:0;height:0";
          element.append(probe);
          const value = probe.getBoundingClientRect().bottom;
          probe.remove();
          return value;
        };
        return Math.abs(bottom(count) - bottom(count.previousElementSibling));
      }),
    );
    assert.ok(baselines.length > 0);
    assert.ok(baselines.every((offset) => offset < 0.1), "List counts share the label baseline: " + baselines);
    await lists.getByRole("button", { name: "Chats", exact: true }).click();
    await side.locator(".projectless").waitFor();
    assert.equal(await side.locator(".ws-projects-heading").count(), 0);
    await lists.getByRole("button", { name: "Projects", exact: true }).click();
    const width = async () => (await page.locator(".col-side").boundingBox()).width;
    const catalog = side.locator(".ws-catalog");
    const inbox = side.locator(".ws-heading-title", { hasText: "Activity inbox" });
    const projects = side.locator(".ws-projects-heading");
    const toggle = page.getByRole("button", { name: "Toggle sidebar", exact: true });
    const open = await width();
    await railButton("Jira").click();
    await page.locator(".tasks-page").first().waitFor();
    assert.equal(await railButton("Jira").getAttribute("aria-current"), "page");
    await railButton("GitLab").hover();
    const activeService = await railButton("Jira").boundingBox();
    const nextService = await railButton("GitLab").boundingBox();
    assert.ok(nextService.y - activeService.y - activeService.height >= 2);
    assert.ok(await projects.isVisible());
    assert.equal(await width(), open);
    assert.equal(await side.locator("[data-worktree-card-active]").count(), 0);
    await shot("page-tasks");
    await side.locator("[data-sidebar-chat]").first().click();
    await page.locator(".tasks-page").first().waitFor({ state: "detached" });
    await page.locator(".workspace-tab-bar").first().waitFor();
    assert.equal(await railButton("Jira").getAttribute("aria-current"), null);

    await railButton("Jira").click();
    await railButton("Activity inbox").click();
    await inbox.waitFor();
    assert.equal(await projects.count(), 0);
    await shot("page-activity");
    await railButton("Close").click();
    await projects.waitFor();
    await page.keyboard.press("ControlOrMeta+b");
    await catalog.waitFor({ state: "detached" });
    assert.equal(await width(), 0);
    await page.addStyleTag({ content: '.hk-window[data-os] { --titlebar-inset: 72px; }' });
    const heading = page.locator(".section-header h1, .section-header h2").first();
    assert.ok((await heading.boundingBox()).x >= 168);
    await shot("folded-tasks");
    await railButton("Go back").click();
    await page.locator(".workspace-home").first().waitFor();
    assert.ok((await page.locator(".workspace-home").first().boundingBox()).x >= 108);
    assert.ok(await page.locator(".workspace-path").first().isVisible());
    await shot("folded");
    await toggle.click();
    await projects.waitFor();

    await railButton("Activity inbox").click();
    await inbox.waitFor();
    assert.equal(await page.locator(".workspace-path").count(), 0);
    await shot("activity");
    await page.reload();
    await inbox.waitFor();

    await set({ uiLanguage: "ru", themeMode: "light" });
    await page.setViewportSize({ width: 900, height: 560 });
    await page.reload();
    await rail.waitFor();
    await side.locator(".ws-heading-title", { hasText: "Входящие" }).waitFor();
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
