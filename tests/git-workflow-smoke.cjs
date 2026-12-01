const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function main() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "hunklo-git-review-smoke-"));
  const repo = path.join(dir, "repo");
  const file = path.join(repo, "example.txt");
  const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trimEnd();
  await fs.mkdir(repo);
  git("init", "-b", "main");
  git("config", "user.name", "Review Smoke");
  git("config", "user.email", "review-smoke@example.invalid");
  const original = Array.from({ length: 50 }, (_, index) => `Line ${index}`).join("\n") + "\n";
  const changed = original.replace("Line 3\n", "First change\n").replace("Line 42\n", "Second change\n");
  await fs.writeFile(file, original);
  git("add", "--", "example.txt");
  git("commit", "-m", "Initial");
  await fs.writeFile(file, changed);

  let preview;
  let browser;
  try {
    preview = await startTempPreview("hunklo-git-preview-");
    browser = await (process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium).launch({
      headless: true,
      executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
    });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(12000);
    const errors = [];
    const requests = [];
    const responses = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("request", (request) => requests.push(request.url()));
    page.on("response", (response) => {
      if (response.url().includes("/api/git/")) responses.push(`${response.status()} ${response.url()}`);
    });
    await page.goto(preview.url);
    await page.getByLabel("Project folder path").fill(repo);
    await page.getByRole("button", { name: "Open", exact: true }).click();
    await page.locator(".composer").waitFor();
    await page.getByRole("button", { name: /Review changes/ }).click();
    await page.locator(".rv-tree-head").waitFor();
    await page.locator("button.tnode", { hasText: "example.txt" }).click();
    await page.locator(".branch-card").getByText("main", { exact: true }).waitFor();
    const apiGitState = await (await page.request.post(`${preview.url}/api/git/state`, { data: { repo } })).json();
    const hunks = page.locator(".dfile .hunk-head");
    await hunks.nth(1).waitFor();
    assert.equal(await hunks.count(), 2);
    const stageButton = hunks.nth(0).getByRole("button", { name: "Stage", exact: true });
    assert.equal(await stageButton.isEnabled(), true);
    const stageResponse = page.waitForResponse((response) => response.url().includes("/api/git/index"), { timeout: 5000 }).catch(() => null);
    await stageButton.click();
    const response = await stageResponse;
    if (!response) throw new Error(`Stage request was not observed. Git state: ${JSON.stringify(apiGitState)}; Requests: ${requests.filter((url) => url.includes("/api/")).join(", ")}; Git responses: ${responses.join("; ")}; button: ${await stageButton.evaluate((button) => button.outerHTML)}; screen: ${(await page.locator("body").innerText()).slice(-1800)}; errors: ${errors.join("; ")}`);
    assert.equal(response.status(), 200, await response.text());
    const staged = git("diff", "--cached");
    const unstaged = git("diff");
    assert.match(staged, /First change/);
    assert.doesNotMatch(staged, /Second change/);
    assert.match(unstaged, /Second change/);
    assert.doesNotMatch(unstaged, /First change/);

    await page.locator(".commit-meta").getByText("1 file staged", { exact: true }).waitFor();
    const showCommit = page.getByRole("button", { name: "Show commit panel" });
    if (await showCommit.count()) await showCommit.click();
    await page.locator(".commit-msg").fill("Commit selected hunk");
    await Promise.all([
      page.waitForResponse((response) => response.url().endsWith("/api/git/commit")),
      page.locator(".commit-actions").getByRole("button", { name: /^Commit\b/ }).click(),
    ]);
    const committed = git("show", "HEAD:example.txt");
    assert.match(committed, /First change/);
    assert.match(committed, /Line 42/);
    assert.doesNotMatch(committed, /Second change/);
    assert.equal(git("log", "-1", "--format=%s"), "Commit selected hunk");
    assert.match(git("diff"), /Second change/);
    assert.equal(git("diff", "--cached"), "");
    const file = page.locator("button.tnode", { hasText: "example.txt" });
    const stagedToast = page.locator(".toast").filter({ hasText: /^Staged example\.txt/ });
    const unstagedToast = page.locator(".toast").filter({ hasText: /^Unstaged example\.txt/ });
    await page.locator(".commit-meta .commit-stage-link:enabled").waitFor();
    await file.getByRole("checkbox", { name: "Stage file", exact: true }).click();
    await stagedToast.waitFor();
    await page.waitForTimeout(2000);
    await file.getByRole("checkbox", { name: "Unstage file", exact: true }).click();
    await unstagedToast.waitFor();
    await stagedToast.waitFor({ state: "detached", timeout: 4500 });
    assert.ok(await unstagedToast.getByRole("button", { name: "Undo" }).isVisible());
    await unstagedToast.waitFor({ state: "detached", timeout: 3500 });
    assert.equal(git("diff", "--cached"), "");
    assert.deepEqual(errors, [], errors.join("\n"));
    console.log("PASS: staged one hunk, committed only that hunk, and preserved the other hunk as unstaged.");
  } finally {
    if (browser) await browser.close();
    if (preview) await preview.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
