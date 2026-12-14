const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { openChat, post } = require("./lib/workspace-smoke.cjs");
const playwright = require(process.env.PLAYWRIGHT_MODULE || "playwright");

async function smoke() {
  const preview = await startTempPreview("soviff-filtered-commit-");
  const { dir, url } = preview;
  const repo = path.join(dir, "project");
  const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" }).trim();
  let browser;
  try {
    await fs.mkdir(repo);
    git("init", "-qb", "main");
    git("config", "user.name", "Soviff");
    git("config", "user.email", "releases@soviff.dev");
    for (const name of ["one.txt", "two.txt", "other.txt"]) await fs.writeFile(path.join(repo, name), name);
    git("add", "one.txt", "two.txt");
    await post(url, "settings/set", { patch: { uiLanguage: "en", pushAfter: false } });
    browser = await playwright[process.env.REVIEW_BROWSER || "chromium"].launch();
    const page = await browser.newPage({ viewport: { width: 1180, height: 800 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const commits = [];
    page.on("request", (req) => {
      if (req.url().endsWith("/api/git/commit")) commits.push(req.postDataJSON());
    });
    await openChat(page, url, repo);
    const side = page.getByRole("complementary", { name: "Right sidebar" });
    const button = name => side.getByRole("button", { name, exact: true });
    const shot = async name => {
      if (process.env.REVIEW_SCREENSHOTS)
        await page.screenshot({ path: path.join(process.env.REVIEW_SCREENSHOTS, name + ".png"), animations: "disabled" });
    };
    await button("Git").click();
    await button("Filter files by name").click();
    const filter = side.getByLabel("Filter files", { exact: true });
    const draft = side.getByLabel("Commit message", { exact: true });
    await filter.fill("one");
    await side.getByText("Staged: 2 · Hidden by filter: 1").waitFor();
    await draft.fill("Commit both files");
    await shot("one-hidden");
    await draft.press("Meta+Enter");
    const dialog = page.getByRole("dialog", { name: "Include hidden staged files?" });
    await dialog.getByText(/Hidden by filter: 1/).waitFor();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await dialog.waitFor({ state: "hidden" });
    assert.equal(commits.length, 0);
    assert.equal(await draft.inputValue(), "Commit both files");
    await filter.fill("other");
    await side.getByText("Staged: 2 · Hidden by filter: 2").waitFor();
    await button("Commit").click();
    await dialog.getByText(/Hidden by filter: 2/).waitFor();
    await shot("all-hidden");
    assert.equal(commits.length, 0);
    const [response] = await Promise.all([
      page.waitForResponse("**/api/git/commit"),
      dialog.getByRole("button", { name: "Commit", exact: true }).click(),
    ]);
    assert.ok(response.ok(), await response.text());
    assert.equal(commits.length, 1);
    assert.equal(git("show", "--format=", "--name-only", "HEAD"), "one.txt\ntwo.txt");
    assert.equal(git("status", "--porcelain"), "?? other.txt");
    assert.deepEqual(errors, []);
    console.log("Filtered commit summary, keyboard, cancel, confirm and index contents passed");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch((error) => { console.error(error); process.exitCode = 1; });
