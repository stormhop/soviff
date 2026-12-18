const { openChat } = require("./lib/workspace-smoke.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function main() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "soviff-git-review-smoke-"));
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
    preview = await startTempPreview("soviff-git-preview-");
    browser = await (process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium).launch({
      headless: true,
      executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
    });
    const page = await browser.newPage({ locale: "en-US", viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await openChat(page, preview.url, repo);
    const side = page.getByRole("complementary", { name: "Right sidebar" });
    await side.getByRole("button", { name: "Git", exact: true }).click();
    await side.getByRole("button", { name: "example.txt", exact: true }).click();
    const section = page.locator("[data-file-diff]:visible");
    await section.getByRole("button", { name: "More diff actions" }).click();
    await page.getByRole("menuitem", { name: "Show hunk actions" }).click();
    const first = section.getByText("Stage hunk 1", { exact: true });
    const second = section.getByText("Stage hunk 2", { exact: true });
    await first.waitFor();
    if (!(await second.isVisible())) {
      const editor = await section.locator(".modified .monaco-editor").first().boundingBox();
      await page.mouse.move(editor.x + 80, editor.y + 120);
      await page.mouse.wheel(0, 800);
      await second.waitFor();
      await first.waitFor({ state: "detached" });
      await page.mouse.wheel(0, -800);
      await first.waitFor();
    }
    const [stage] = await Promise.all([
      page.waitForResponse(response => response.url().endsWith("/api/git/index")),
      first.click(),
    ]);
    assert.ok(stage.ok(), await stage.text());
    const staged = git("diff", "--cached");
    const unstaged = git("diff");
    assert.match(staged, /First change/);
    assert.doesNotMatch(staged, /Second change/);
    assert.match(unstaged, /Second change/);
    assert.doesNotMatch(unstaged, /First change/);

    await side.getByRole("textbox", { name: "Commit message" }).fill("Commit selected hunk");
    const [response] = await Promise.all([
      page.waitForResponse(response => response.url().endsWith("/api/git/commit")),
      side.getByRole("button", { name: "Commit", exact: true }).click(),
    ]);
    assert.ok(response.ok(), await response.text());
    const committed = git("show", "HEAD:example.txt");
    assert.match(committed, /First change/);
    assert.match(committed, /Line 42/);
    assert.doesNotMatch(committed, /Second change/);
    assert.equal(git("log", "-1", "--format=%s"), "Commit selected hunk");
    assert.match(git("diff"), /Second change/);
    assert.equal(git("diff", "--cached"), "");
    await side.getByRole("button", { name: "Stage Files", exact: true }).click();
    const stagedRow = side.getByRole("region", { name: "Staged Changes", exact: true });
    await stagedRow.locator('[data-file="example.txt"]').hover();
    await stagedRow.getByRole("button", { name: "Unstage example.txt" }).click();
    await side.getByRole("button", { name: "Stage Files", exact: true }).waitFor();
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
