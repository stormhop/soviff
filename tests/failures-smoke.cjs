const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");

async function smoke() {
  const preview = await startTempPreview("soviff-failures-", process.env, { fixture: "demo" });
  let browser;
  try {
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const post = async (route, data = {}) => {
      const response = await page.request.post(preview.url + "/api/" + route, { data });
      assert.ok(response.ok(), await response.text());
      return response.json();
    };
    const shot = async (name) => {
      if (process.env.REVIEW_SCREENSHOTS) await page.screenshot({ path: process.env.REVIEW_SCREENSHOTS + "/failures-" + name + ".png" });
    };
    const language = process.env.REVIEW_LANGUAGE || "en";
    await post("settings/set", { patch: { uiLanguage: language, onboarding: { done: true } } });
    const project = Object.fromEntries((await post("projects/list")).map((item) => [item.id, item]));
    const open = async (id) => {
      await page.goto(preview.url + "/#screen=workspaces&ws=" + id);
      await page.locator('[data-workspace-layout="' + id + '"]').waitFor();
    };
    await open("beacon-main");
    await page.keyboard.press("ControlOrMeta+Shift+g");
    await fs.rm(project.beacon.path + "/.git", { recursive: true, force: true });
    await page.reload();
    await page.locator(".right-sidebar").waitFor();
    await page.waitForTimeout(1500);
    assert.equal(await page.getByText(/fatal:/).count(), 0);
    await shot("git-removed");

    await open("atlas-main");
    await fs.rm(project.atlas.path, { recursive: true, force: true });
    if (language === "en") {
      const pane = page.locator('[data-workspace-layout="atlas-main"]');
      await pane.getByText("Folder unavailable", { exact: true }).waitFor();
      await pane.getByRole("button", { name: "Locate project folder" }).waitFor();
      assert.equal(await page.getByText(/fatal:|Error:/).count(), 0);
      await shot("folder-removed");
      await pane.getByRole("button", { name: "Remove project…" }).click();
      await page.locator("[role=dialog], [role=alertdialog]").getByRole("button", { name: "Remove project" }).click();
      await page.locator(".ws-project").filter({ hasText: "Atlas" }).waitFor({ state: "detached" });
      assert.deepEqual((await post("projects/list")).map((item) => item.id).includes("atlas"), false);
    } else {
      await page.waitForTimeout(7000);
      await shot("folder-removed");
    }
    assert.equal(await page.locator(".app-error").count(), 0);
    assert.deepEqual(errors, []);
    assert.equal(preview.process.exitCode, null);
    console.log("PASS: deleted repository and project folders are explained, and the project can be removed.");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
