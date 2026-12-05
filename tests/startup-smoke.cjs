const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke() {
  const preview = await startTempPreview("hunklo-startup-", process.env, { fixture: "orca-parity" });
  const engine = process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium;
  const launch = () => engine.launchPersistentContext(path.join(preview.dir, "browser"), { reducedMotion: "reduce" });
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
    const nav = () => page.getByRole("navigation", { name: "App navigation" });
    const heading = name => page.getByRole("heading", { name, exact: true });
    await nav().getByRole("button", { name: "Tasks", exact: true }).click();
    await heading("Tasks").waitFor();
    await nav().getByRole("button", { name: "Automations", exact: true }).click();
    await heading("Automations").waitFor();
    await page.getByRole("button", { name: "Go back" }).click();
    await heading("Tasks").waitFor();

    await context.close();
    context = await launch();
    page = await open();
    await page.waitForURL(/#screen=tasks$/);
    await heading("Tasks").waitFor();
    await nav().getByRole("button", { name: "Automations", exact: true }).click();
    await heading("Automations").waitFor();

    const popout = await open("/?popout=dashboard#screen=dashboard");
    await popout.close();
    await page.close();
    page = await open();
    await page.waitForURL(/#screen=automations$/);
    await heading("Automations").waitFor();
    await screenshot(page, "automations-reopened");

    await page.close();
    page = await open("/#/settings/terminal");
    await page.waitForURL(/#screen=settings&sec=terminal$/);
    await page.getByRole("button", { name: "Back to app" }).waitFor();
    await page.close();
    let resumePreferences;
    const preferencesPaused = new Promise(resolve => { resumePreferences = resolve; });
    page = await open("/", page => page.route("**/api/preferences", async route => {
      await preferencesPaused;
      await route.continue();
    }));
    await page.waitForURL(/#screen=settings&sec=terminal$/);
    await screenshot(page, "settings-reopened");
    await page.getByRole("button", { name: "Back to app" }).click();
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
