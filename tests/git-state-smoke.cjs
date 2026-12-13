const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { openChat, post } = require("./lib/workspace-smoke.cjs");

async function smoke(engine) {
  const preview = await startTempPreview("soviff-git-state-");
  let browser;
  try {
    const repo = path.join(preview.dir, "drafts");
    await fs.mkdir(repo);
    const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" }).trim();
    git("init", "-qb", "main");
    git("config", "user.name", "Git smoke");
    git("config", "user.email", "smoke@example.test");
    await fs.writeFile(path.join(repo, "visible.txt"), "first");
    await fs.writeFile(path.join(repo, "hidden.txt"), "second");
    await post(preview.url, "settings/set", { patch: { uiLanguage: "en", pushAfter: false } });
    browser = await engine.launch();
    const page = await browser.newPage({ viewport: { width: 1100, height: 720 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await openChat(page, preview.url, repo);
    const side = page.locator(".right-sidebar");
    const button = name => side.getByRole("button", { name, exact: true });
    await button("Git").click();
    await button("Filter files by name").click();
    await side.getByLabel("Filter files", { exact: true }).fill("visible");
    await side.locator('[data-file="visible.txt"]').waitFor();
    assert.equal(await side.locator('[data-file="hidden.txt"]').count(), 0);
    assert.ok(await button("Stage Files").isDisabled(), "Stage Files would include hidden files");
    await side.locator('[data-file="visible.txt"]').hover();
    await button("Stage visible.txt").click();
    await button("Clear file filter").click();
    await button("Commit").waitFor();
    assert.equal(git("diff", "--cached", "--name-only"), "visible.txt");

    const draft = side.getByRole("textbox", { name: "Commit message" });
    const generate = button("Generate commit message");
    await page.route("**/api/git/agent-action", route => route.fulfill({ json: "Generated title" }), { times: 1 });
    await generate.click();
    await page.waitForFunction(() => document.querySelector(".scm-composer textarea")?.value === "Generated title");
    let completeGeneration;
    const generation = new Promise(resolve => { completeGeneration = resolve; });
    await page.route("**/api/git/agent-action", async route => {
      await generation;
      await route.fulfill({ json: "Late response" });
    });
    const requestedGeneration = page.waitForRequest("**/api/git/agent-action");
    await generate.click();
    await requestedGeneration;
    await draft.fill("First version");
    completeGeneration();
    await generate.and(page.locator(":enabled")).waitFor();
    assert.equal(await draft.inputValue(), "First version");
    const failure = "Cannot read index " + "x".repeat(300);
    await page.route("**/api/git/state", r => r.fulfill({ status: 500, json: { error: failure } }));
    await button("Refresh branch compare").click();
    const alert = side.getByRole("alert").filter({ hasText: failure });
    await alert.waitFor();
    assert.ok(await alert.evaluate(e => e.scrollWidth <= e.clientWidth + 1));
    assert.equal(await button("Commit").count(), 0);
    await page.unroute("**/api/git/state");
    await button("Retry").click();
    await draft.waitFor();
    assert.equal(await draft.inputValue(), "First version");

    for (const [code, error, expected] of [
      ["git_signing_failed", "gpg failed to sign", "Git could not sign the commit"],
      ["git_index_locked", "index.lock exists", "Git index locked"],
      ["git_nothing_to_commit", "nothing to commit", "Nothing to commit."],
      ["git_identity_required", "Enter a name and email for this commit", "Enter a name and email"],
      [undefined, "Connection interrupted", "Connection interrupted"],
    ]) {
      await page.route("**/api/git/commit", route => route.fulfill({ status: 400, json: { code, error } }), { times: 1 });
      await button("Commit").click();
      await side.getByRole("alert").filter({ hasText: expected }).waitFor();
      if (code === "git_identity_required") {
        assert.ok(await button("Retry Commit").isDisabled());
        await side.getByLabel("Author name").fill("Test");
        await side.getByLabel("Author email").fill("test@example.test");
        await button("Retry Commit").and(page.locator(":enabled")).waitFor();
      }
      assert.equal(await side.getByRole("button", { name: /Fix with AI/ }).count(), 0);
      assert.equal(await draft.inputValue(), "First version");
      await button("Dismiss error").click();
    }

    let finish;
    const ready = new Promise(resolve => { finish = resolve; });
    await page.route("**/api/git/commit", async route => {
      await ready;
      await route.continue();
    });
    const requested = page.waitForRequest("**/api/git/commit");
    await button("Commit").click();
    await requested;
    await draft.fill("Second version");
    finish();
    await button("Stage Files").waitFor();
    assert.equal(git("log", "-1", "--format=%s"), "First version");
    assert.equal(git("ls-files"), "visible.txt");
    assert.equal(await draft.inputValue(), "Second version");
    await button("Stage Files").click();
    await button("Commit").click();
    await button("Publish Branch").waitFor();
    assert.ok(await button("Publish Branch").isDisabled());
    assert.equal(git("log", "-1", "--format=%s"), "Second version");
    assert.deepEqual(errors, []);
    console.log(engine.name(), "filtered staging, stale state, retry, first commit and next draft passed");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke(process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
