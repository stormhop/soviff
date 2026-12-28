const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { connectSpaces } = require("./lib/task-navigation.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-agent-rules-", process.env, { fixture: "demo" });
  let browser;
  try {
    browser = await (process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium).launch();
    const context = await browser.newContext({ viewport: { width: 1100, height: 760 }, reducedMotion: "reduce" });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const errors = [];
    context.on("weberror", (error) => errors.push(String(error.error())));
    const shot = (target, name) => process.env.SMOKE_SHOTS
      ? target.screenshot({ path: path.join(process.env.SMOKE_SHOTS, name + ".png") }) : undefined;
    const settings = async (patch = {}) => (await page.request.post(preview.url + "/api/settings/set", { data: { patch } })).json();
    await settings({ onboarding: { done: true }, uiLanguage: "ru" });
    await page.goto(preview.url + "/#screen=settings&sec=agents");
    const rules = page.locator("#agent-rules");
    const pattern = rules.getByLabel("Шаблон правила");
    const block = rules.getByRole("button", { name: "Добавить правило", exact: true });
    await pattern.fill("rm (x)");
    assert.equal(await block.isDisabled(), true);
    await pattern.fill("git push");
    await block.click();
    await rules.getByRole("listitem").filter({ hasText: "git push" }).waitFor();
    assert.deepEqual((await settings()).permissions.rules, [
      { pattern: "git push", tool: "Bash", action: "deny", scope: "all", source: "user" },
    ]);
    await rules.scrollIntoViewIfNeeded();
    await shot(page, "agent-rules");
    await rules.getByRole("button", { name: "Удалить правило git push" }).click();
    await rules.getByText("Правил пока нет.").waitFor();
    assert.deepEqual((await settings()).permissions.rules, []);

    await connectSpaces(preview.url, { GitLab: "cli" });
    await page.goto(preview.url + "/#screen=tasks");
    await page.locator(".tasks-page").waitFor();
    assert.equal(await page.getByRole("button", { name: "Открыть в отдельном окне" }).count(), 0);
    const [tasks] = await Promise.all([
      page.waitForEvent("popup"),
      page.evaluate(() => { window.open("/?popout=tasks#screen=tasks&source=GitLab", "soviff-tasks"); }),
    ]);
    await tasks.getByRole("heading", { name: /^(GitHub|GitLab)$/ }).first().waitFor();
    assert.equal(await tasks.locator(".ws-sidebar").count(), 0);
    assert.equal(await tasks.getByRole("button", { name: "Открыть в отдельном окне" }).count(), 0);
    const refresh = tasks.getByRole("button", { name: "Refresh", exact: true });
    await refresh.waitFor();
    assert.equal(await refresh.count(), 1);
    await shot(tasks, "tasks-window");
    await tasks.evaluate(() => { location.hash = "#screen=workspaces&ws=pagination"; });
    await page.waitForURL(/ws=pagination/);
    await tasks.waitForURL(/screen=tasks/);
    assert.deepEqual(errors, []);
    console.log("Agent rules and the separate tasks window passed");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
