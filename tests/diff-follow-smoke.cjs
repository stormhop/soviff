const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { openChat, post } = require("./lib/workspace-smoke.cjs");
const playwright = require(process.env.PLAYWRIGHT_MODULE || "playwright");

async function smoke() {
  const preview = await startTempPreview("soviff-diff-follow-");
  const { dir, url } = preview;
  const repo = path.join(dir, "project");
  const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" }).trim();
  let browser;
  try {
    await fs.mkdir(repo);
    git("init", "-qb", "main");
    git("config", "user.name", "Soviff");
    git("config", "user.email", "releases@soviff.dev");
    await fs.writeFile(path.join(repo, "one.txt"), "before\n");
    git("add", "one.txt");
    git("commit", "-qm", "Initial");
    await fs.writeFile(path.join(repo, "one.txt"), "after\n");
    await post(url, "settings/set", { patch: { uiLanguage: "en", pushAfter: false } });
    browser = await playwright[process.env.REVIEW_BROWSER || "chromium"].launch({
      executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
    });
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await openChat(page, url, repo);
    const side = page.getByRole("complementary", { name: "Right sidebar" });
    const diff = page.locator('[data-file-diff="one.txt"]:visible');
    const tabs = page.getByRole("tab", { name: /one\.txt/ });
    const showsChange = async (editable) => {
      await page.locator(`[data-file-diff="one.txt"][data-editable="${editable}"]:visible`).waitFor();
      await diff.locator(".modified .view-line", { hasText: "after" }).waitFor();
      assert.equal(await diff.getByText("No changes in").count(), 0);
      assert.equal(await tabs.count(), 1);
    };
    const act = async (name) => {
      await diff.getByRole("button", { name: "More diff actions" }).click();
      await page.getByRole("menuitem", { name }).click();
    };
    await side.getByRole("button", { name: "Git", exact: true }).click();
    await side.getByRole("button", { name: "one.txt", exact: true }).click();
    await showsChange(true);
    await act("Stage file");
    await showsChange(false);
    await act("Unstage file");
    await showsChange(true);
    await act("Stage file");
    await showsChange(false);
    await side.getByLabel("Commit message", { exact: true }).fill("Change one");
    const [response] = await Promise.all([
      page.waitForResponse("**/api/git/commit"),
      side.getByRole("button", { name: "Commit", exact: true }).click(),
    ]);
    assert.ok(response.ok(), await response.text());
    await diff.getByRole("button", { name: "More diff actions" }).waitFor({ state: "hidden" });
    await showsChange(false);
    assert.equal(git("status", "--porcelain"), "");
    if (process.env.REVIEW_SCREENSHOTS)
      await page.screenshot({ path: path.join(process.env.REVIEW_SCREENSHOTS, "diff-follow.png"), animations: "disabled" });
    await fs.writeFile(path.join(repo, "one.txt"), "after terminal\n");
    await side.getByRole("button", { name: "one.txt", exact: true }).click();
    await page.locator('[data-file-diff="one.txt"][data-editable="true"]:visible').waitFor();
    await diff.locator(".modified .view-line", { hasText: "terminal" }).waitFor();
    git("commit", "-qam", "Terminal commit");
    git("commit", "-q", "--allow-empty", "-m", "Next commit");
    await page.locator('[data-file-diff="one.txt"][data-editable="false"]:visible').waitFor();
    await diff.locator(".modified .view-line", { hasText: "terminal" }).waitFor();
    assert.equal(await diff.getByText("No changes in").count(), 0);

    await fs.writeFile(path.join(repo, "one.txt"), "after agent\n");
    await side.getByRole("button", { name: "one.txt", exact: true }).click();
    await diff.locator(".modified .view-line", { hasText: "agent" }).waitFor();
    await page.getByRole("tab", { name: "Smoke review", exact: true }).click();
    await diff.waitFor({ state: "hidden" });
    git("commit", "-qam", "Agent commit");
    await side.getByRole("button", { name: "one.txt", exact: true }).waitFor({ state: "hidden" });
    await page.getByRole("tab", { name: /one\.txt/ }).last().click();
    await page.locator('[data-file-diff="one.txt"][data-editable="false"]:visible').waitFor();
    await diff.locator(".modified .view-line", { hasText: "agent" }).waitFor();
    assert.equal(await diff.getByText("No changes in").count(), 0);
    assert.deepEqual(errors, []);
    console.log("Diff tab follows its file through stage, unstage and commits from Git, a terminal and a hidden tab");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch((error) => { console.error(error); process.exitCode = 1; });
