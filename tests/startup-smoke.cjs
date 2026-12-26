const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { connectSpaces } = require("./lib/task-navigation.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-startup-", process.env, { fixture: "demo" });
  await connectSpaces(preview.url, { Jira: "site" });
  const engine = process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium;
  const launch = () => engine.launchPersistentContext(path.join(preview.dir, "browser"), { reducedMotion: "reduce", locale: "en-US" });
  let context;
  try {
    context = await launch();
    const errors = [];
    async function open(route = "/", setup) {
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      page.on("pageerror", error => errors.push(error.message));
      await setup?.(page);
      await page.goto(preview.url + route);
      return page;
    }

    async function screenshot(page, name) {
      if (!process.env.REVIEW_SCREENSHOTS) return;
      await fs.mkdir(process.env.REVIEW_SCREENSHOTS, { recursive: true });
      await page.screenshot({ path: path.join(process.env.REVIEW_SCREENSHOTS, name + ".png") });
    }

    let page = await open();
    const workspaceURL = /#screen=workspaces&ws=/;
    const selectedTab = () => page.locator('.workspace-tab-bar [role="tab"][aria-selected="true"]').first();
    await page.waitForURL(workspaceURL);
    await selectedTab().waitFor();
    await page.waitForFunction(() => location.hash.includes("&tab="));
    const workspaceHash = new URL(page.url()).hash;
    const tabName = await selectedTab().innerText();
    const nav = () => page.locator(".ws-sidebar");
    const heading = name => page.getByRole("heading", { name, exact: true });
    await nav().locator('[data-task-source="jira"]').click();
    await heading("Jira").waitFor();
    await page.getByRole("button", { name: "Go back" }).click();
    await page.waitForURL(workspaceURL);
    await page.getByRole("button", { name: "Go forward" }).click();
    await heading("Jira").waitFor();

    await context.close();
    context = await launch();
    page = await open();
    await page.waitForURL(/#screen=tasks&source=Jira$/);
    await heading("Jira").waitFor();

    assert.equal(await page.getByRole("button", { name: "Open in a separate window" }).count(), 0);
    assert.equal(await page.locator("[data-task-source=github]").count(), 0);
    const popout = await open("/?popout=tasks#screen=tasks&source=Jira");
    await popout.waitForURL(/\?popout=tasks#screen=tasks&source=Jira$/);
    await popout.getByRole("heading", { name: "Jira", exact: true }).waitFor();
    await popout.close();
    const legacy = await open("/?popout=tasks#screen=tasks");
    await legacy.close();
    await page.close();
    page = await open();
    await page.waitForURL(/#screen=tasks&source=Jira$/);
    await heading("Jira").waitFor();
    await screenshot(page, "tasks-reopened");

    await page.close();
    page = await open("/#/settings/terminal");
    await page.waitForURL(/#screen=settings&sec=terminal$/);
    await page.getByRole("button", { name: "Close settings" }).waitFor();
    await page.close();
    let resumePreferences;
    const preferencesPaused = new Promise(resolve => { resumePreferences = resolve; });
    page = await open("/", page => page.route("**/api/preferences", async route => {
      await preferencesPaused;
      await route.continue();
    }));
    await page.waitForURL(/#screen=settings&sec=terminal$/);
    await screenshot(page, "settings-reopened");
    await page.getByRole("button", { name: "Close settings" }).click();
    resumePreferences();
    await page.waitForURL(url => url.hash === workspaceHash);
    assert.equal(await selectedTab().innerText(), tabName);

    await page.close();
    page = await open();
    await page.waitForURL(url => url.hash === workspaceHash);
    assert.equal(await selectedTab().innerText(), tabName);
    assert.deepEqual(errors, []);
    console.log("Startup smoke passed");
  } finally {
    await context?.close();
    await preview.close();
  }
}

smoke().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
