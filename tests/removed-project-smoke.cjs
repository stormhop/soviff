const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-removed-project-", process.env, { fixture: "demo" });
  let browser;
  try {
    browser = await (process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium).launch();
    const page = await browser.newPage({ viewport: { width: 1240, height: 800 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(7500);
    const post = async (method, data = {}) => {
      const response = await page.request.post(preview.url + "/api/" + method, { data });
      assert.ok(response.ok(), await response.text());
      return response.json();
    };
    const dir = await fs.realpath(preview.dir);
    const state = path.join(preview.state, (await fs.readdir(preview.state)).find(name => name.startsWith("demo-")));
    const old = path.join(dir, "removed-repo");
    execFileSync("git", ["init", "-q", "-b", "main", old]);
    const removed = await post("project/add", { path: old });
    await post("project/remove", { id: removed.id });
    await fs.rm(old, { recursive: true });
    const projects = await post("projects/list");
    const atlas = projects.find(p => p.id === "atlas").path;
    assert.ok(!projects.some(p => p.id === removed.id));
    await fs.writeFile(path.join(state, "preferences.json"), JSON.stringify({ repo: atlas, recent: [atlas, old] }));
    const second = await post("chat/create", { workspaceId: "beacon-main", provider: "codex", title: "Another session" });
    const errors = [];
    const stale = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("request", r => {
      if (r.url().includes("/api/") && r.postData()?.includes(JSON.stringify(old))) stale.push(new URL(r.url()).pathname);
    });
    const loaded = page.waitForResponse(r => r.url().endsWith("/api/threads/list") && r.ok());
    await page.route("**/api/preferences", async route => {
      const response = await route.fetch();
      await loaded;
      await route.fulfill({ response });
    });
    await page.goto(preview.url + "/#screen=workspaces&ws=pagination&tab=chat:search");
    await page.locator("[data-native-chat-user-message]").first().waitFor();
    assert.ok((await post("preferences")).recent.includes(old));
    for (const [ws, id] of [["beacon-main", second.id], ["pagination", "search"]]) {
      await page.evaluate(hash => { location.hash = hash; }, "#screen=workspaces&ws=" + ws + "&tab=chat:" + id);
      await page.locator('[data-tab-id="chat:' + id + '"][data-active=true]').waitFor();
      await page.locator("[data-native-chat-prompt-editor]:visible").first().waitFor();
    }
    await page.waitForTimeout(300);
    if (process.env.SMOKE_SHOTS) {
      await fs.mkdir(process.env.SMOKE_SHOTS, { recursive: true });
      await page.screenshot({path: path.join(process.env.SMOKE_SHOTS, "session.png")});
    }
    assert.deepEqual(stale, [], "opening unrelated sessions must not query a removed project");
    assert.doesNotMatch(await page.locator("body").innerText(), /cannot change to|removed-repo/);
    assert.deepEqual(errors, []);
    console.log("Opening sessions with an unavailable, removed project in recent repositories passed");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch(error => { console.error(error); process.exitCode = 1; });
