const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { connectSpaces } = require("./lib/task-navigation.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-skeletons-", process.env, { fixture: "demo" });
  const shots = process.env.SMOKE_SHOTS;
  let browser;
  try {
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(7000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const accounts = {
      accounts: [
        { id: "me", login: "me", host: "github.com", provider: "GitHub" },
        { id: "work", login: "me", host: "gitlab.example.test", provider: "GitLab" },
      ],
    };
    await page.route("**/api/integrations/accounts", (route) => route.fulfill({ json: accounts }));
    await connectSpaces(preview.url, { GitHub: "me", GitLab: "work" });
    const workspace = "#screen=workspaces&ws=pagination&tab=chat:search";
    const screens = [
      ["skills", "#screen=settings&sec=skills", ["skills/list"], "[data-skills-settings]"],
      ["tasks", "#screen=tasks&source=GitHub", ["hosted/inbox"], ".tasks-page"],
      ["merge-requests", "#screen=tasks&source=GitLab", ["hosted/inbox"], ".gl-body"],
      ["projects", workspace, ["projects/list"], ".ws-catalog"],
      ["chat", workspace, ["chat/read", "thread/get"], "[data-native-chat-loading-cue]"],
      ["files", workspace, ["fs/list"], ".rs-files"],
      ["git", workspace, ["git/state"], ".rs-git", "Source Control"],
      ["history", workspace, ["sessions/"], ".session-history", "History"],
      ["stats", "#screen=settings&sec=stats", ["stats/read"], ".settings-layout"],
    ];
    for (const [themeMode, uiLanguage] of [["dark", "ru"], ["light", "en"]]) {
      const saved = await page.request.post(preview.url + "/api/settings/set", { data: { patch: { onboarding: { done: true }, uiLanguage, themeMode } } });
      assert.ok(saved.ok(), await saved.text());
      for (const [name, hash, held, scope, panel] of screens) {
        const waiting = [];
        const hold = async (route) => {
          if (!held.some((part) => route.request().url().includes("/api/" + part))) return route.fallback();
          await new Promise((resolve) => waiting.push(resolve));
          await route.continue().catch(() => undefined);
        };
        await page.goto("about:blank");
        await page.evaluate(() => undefined);
        await page.route("**/api/**", hold);
        await page.goto(preview.url + "/" + hash);
        if (panel) await page.locator(`[data-panel="${panel}"]`).click();
        if (name === "files") await page.locator('[data-panel="Explorer"]').click();
        const bones = page.locator(scope + " .animate-pulse");
        await bones.first().waitFor().catch(() => { throw new Error("No skeleton on " + name); });
        for (let i = 0; i < 50 && !waiting.length; i++) await page.waitForTimeout(100);
        assert.ok(waiting.length > 0, name + " did not wait for data");
        await page.waitForTimeout(500);
        assert.ok(await bones.first().isVisible(), "Skeleton disappears early on " + name);
        if (shots) {
          await fs.mkdir(shots, { recursive: true });
          await page.screenshot({ path: path.join(shots, name + "-" + themeMode + ".png") });
        }
        assert.ok(await page.locator(scope).first().evaluate((element) => element.scrollWidth <= element.clientWidth + 1), name + " overflows");
        await page.unroute("**/api/**", hold);
        waiting.splice(0).forEach((resolve) => resolve());
        await bones.first().waitFor({ state: "detached" }).catch(() => { throw new Error("Skeleton stays on " + name); });
      }
    }
    assert.deepEqual(errors, []);
    console.log("Loading skeletons passed");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
