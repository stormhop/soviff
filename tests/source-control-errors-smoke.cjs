const { openChat, post } = require("./lib/workspace-smoke.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function main() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "soviff-scm-errors-"));
  const repo = path.join(dir, "repo");
  const bare = path.join(dir, "bare.git");
  const other = path.join(dir, "other");
  const gitIn = (cwd, ...args) =>
    execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trimEnd();

  await fs.mkdir(repo);
  gitIn(repo, "init", "-b", "main");
  gitIn(repo, "config", "user.name", "Smoke User");
  gitIn(repo, "config", "user.email", "smoke@example.invalid");
  await fs.writeFile(path.join(repo, "app.ts"), "export const v = 1;\n");
  gitIn(repo, "add", "app.ts");
  gitIn(repo, "commit", "-m", "Initial");

  execFileSync("git", ["init", "--bare", "-b", "main", bare]);
  gitIn(repo, "remote", "add", "origin", bare);
  gitIn(repo, "push", "-u", "origin", "main");

  execFileSync("git", ["clone", bare, other]);
  gitIn(other, "config", "user.name", "Other User");
  gitIn(other, "config", "user.email", "other@example.invalid");

  let preview;
  let browser;
  try {
    preview = await startTempPreview("soviff-scm-errors-preview-");
    browser = await chromium.launch({
      headless: true,
      executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
    });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));

    await post(preview.url, "settings/set", { patch: { themeMode: "dark" } });
    await openChat(page, preview.url, repo);
    const side = page.getByRole("complementary", { name: "Right sidebar" });
    await side.getByRole("button", { name: "Source Control" }).click();

    const preCommit = path.join(repo, ".git", "hooks", "pre-commit");
    await fs.writeFile(
      preCommit,
      "#!/bin/sh\necho 'Stdout lint check failed'\necho 'Missing semicolon in app.ts'\nexit 1\n",
      { mode: 0o700 },
    );
    await fs.writeFile(path.join(repo, "app.ts"), "export const v = 2;\n");

    await side.getByRole("button", { name: "Stage Files", exact: true }).click();
    const composer = side.getByRole("textbox", { name: "Commit message" });
    await composer.waitFor();
    await composer.fill("Update version");
    await side.getByRole("button", { name: "Commit", exact: true }).click();

    await side.getByRole("alert").getByText("Stdout lint check failed").waitFor();
    await side.getByText("Missing semicolon in app.ts").waitFor();
    await side.getByRole("button", { name: /Fix with AI/ }).waitFor();
    assert.equal(await composer.inputValue(), "Update version");

    if (process.env.REVIEW_SCREENSHOTS) {
      await fs.mkdir(process.env.REVIEW_SCREENSHOTS, { recursive: true });
      await page.screenshot({ path: path.join(process.env.REVIEW_SCREENSHOTS, "scm-hook-en-dark.png") });
    }

    await side.getByRole("button", { name: "Dismiss error" }).click();
    assert.equal(await side.getByRole("alert").count(), 0);

    await fs.rm(preCommit);
    await side.getByRole("button", { name: "Commit", exact: true }).click();
    await side.getByRole("button", { name: "Push", exact: true }).waitFor();

    await fs.writeFile(path.join(other, "remote.txt"), "remote change\n");
    gitIn(other, "add", "remote.txt");
    gitIn(other, "commit", "-m", "Remote advance");
    gitIn(other, "push");

    await side.getByRole("button", { name: "Push", exact: true }).click();
    await side.getByRole("alert").getByText(/Push rejected because the remote branch has newer commits/).waitFor();
    await side.getByRole("button", { name: "Pull", exact: true }).waitFor();
    await side.getByRole("button", { name: "Sync", exact: true }).waitFor();
    assert.equal(await side.getByRole("button", { name: /Fix with AI/ }).count(), 0);

    if (process.env.REVIEW_SCREENSHOTS) {
      await page.screenshot({ path: path.join(process.env.REVIEW_SCREENSHOTS, "scm-push-rejected-en-dark.png") });
    }

    await side.getByRole("button", { name: "Pull", exact: true }).click();
    await side.getByRole("button", { name: "Push", exact: true }).waitFor();

    const preReceive = path.join(bare, "hooks", "pre-receive");
    await fs.writeFile(
      preReceive,
      "#!/bin/sh\necho 'Protected branch main requires review' >&2\nexit 1\n",
      { mode: 0o700 },
    );

    await side.getByRole("button", { name: "Push", exact: true }).click();
    await side.getByRole("alert").getByText("Remote rejected the push.").waitFor();
    await side.getByText(/Protected branch main requires review/).waitFor();
    assert.equal(await side.getByRole("button", { name: /Fix with AI/ }).count(), 0);

    if (process.env.REVIEW_SCREENSHOTS) {
      await post(preview.url, "settings/set", { patch: { uiLanguage: "ru", themeMode: "light" } });
      await page.reload();
      await page.waitForFunction(() => document.documentElement.lang === "ru");
      const ruSide = page.getByRole("complementary", { name: "Правая боковая панель" });
      await ruSide.getByRole("button", { name: "Управление версиями" }).click();
      await fs.writeFile(path.join(repo, "app.ts"), "export const v = 3;\n");
      await ruSide.getByRole("button", { name: "Добавить файлы в индекс", exact: true }).click();
      await ruSide.getByRole("textbox", { name: "Сообщение коммита" }).fill("Тестовый коммит");
      await ruSide.getByRole("button", { name: "Закоммитить", exact: true }).click();
      await ruSide.getByRole("button", { name: "Отправить", exact: true }).waitFor();
      await ruSide.getByRole("button", { name: "Отправить", exact: true }).click();
      await ruSide.getByRole("alert").getByText("Удалённый сервер отклонил отправку.").waitFor();
      await page.screenshot({ path: path.join(process.env.REVIEW_SCREENSHOTS, "scm-remote-rejected-ru-light.png") });
    }

    assert.deepEqual(errors, [], errors.join("\n"));
    console.log("PASS: source control error handling smoke passed");
  } finally {
    if (browser) await browser.close();
    if (preview) await preview.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
