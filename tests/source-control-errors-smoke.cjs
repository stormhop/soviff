const { openChat, post } = require("./lib/workspace-smoke.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const http = require("node:http");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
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
  let mockGit;
  let mockStatus = 403;
  try {
    mockGit = http.createServer((req, res) => {
      res.writeHead(mockStatus, { "content-type": "text/plain", "www-authenticate": "Basic realm=\"mock-git\"" });
      res.end(mockStatus === 401 ? "Authentication required" : "Write access to repository not granted");
    });
    await new Promise((resolve) => mockGit.listen(0, "127.0.0.1", resolve));
    const mockGitUrl = `http://user:token-secret@127.0.0.1:${mockGit.address().port}/repo.git`;
    preview = await startTempPreview("soviff-scm-errors-preview-");
    browser = await (process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium).launch({
      headless: true,
      executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
    });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));

    await post(preview.url, "settings/set", { patch: { themeMode: "dark", uiLanguage: "en" } });
    await openChat(page, preview.url, repo);
    const side = page.getByRole("complementary", { name: "Right sidebar" });
    await side.getByRole("button", { name: "Git", exact: true }).click();

    async function refreshGit(panel, label) {
      const button = panel.getByRole("button", { name: label, exact: true });
      await button.click();
      await button.locator("svg.animate-spin").waitFor();
      assert.equal(await button.getAttribute("aria-busy"), "true");
      await button.locator("svg.animate-spin").waitFor({ state: "detached" });
      assert.equal(await button.isEnabled(), true);
    }

    const preCommit = path.join(repo, ".git", "hooks", "pre-commit");
    await fs.writeFile(
      preCommit,
      "#!/bin/sh\necho 'Stdout lint check failed'\necho 'Missing semicolon in app.ts'\nexit 1\n",
      { mode: 0o700 },
    );
    await fs.writeFile(path.join(repo, "app.ts"), "export const v = 2;\n");

    await refreshGit(side, "Refresh branch compare");
    await side.getByRole("button", { name: "Stage Files", exact: true }).click();
    const composer = side.getByRole("textbox", { name: "Commit message" });
    await composer.waitFor();
    await composer.fill("Update version");
    const countBeforeHook = Number(gitIn(repo, "rev-list", "--count", "HEAD"));
    await side.getByRole("button", { name: "Commit", exact: true }).click();

    await side.getByRole("alert").getByText("Stdout lint check failed").waitFor();
    await side.getByText("Missing semicolon in app.ts").waitFor();
    await side.getByRole("button", { name: /Fix with AI/ }).waitFor();
    assert.equal(await composer.inputValue(), "Update version");
    assert.equal(Number(gitIn(repo, "rev-list", "--count", "HEAD")), countBeforeHook);

    if (process.env.REVIEW_SCREENSHOTS) {
      await fs.mkdir(process.env.REVIEW_SCREENSHOTS, { recursive: true });
      await page.screenshot({ path: path.join(process.env.REVIEW_SCREENSHOTS, "scm-hook-en-dark.png") });
    }

    await side.getByRole("button", { name: "Dismiss error" }).click();
    assert.equal(await side.getByRole("alert").count(), 0);
    assert.equal(await composer.inputValue(), "Update version");

    await fs.rm(preCommit);
    await side.getByRole("button", { name: "Commit", exact: true }).click();
    await side.getByRole("button", { name: "Push", exact: true }).waitFor();
    assert.equal(Number(gitIn(repo, "rev-list", "--count", "HEAD")), countBeforeHook + 1);

    const initialHead = gitIn(repo, "rev-parse", "HEAD");
    const initialCount = Number(gitIn(repo, "rev-list", "--count", "HEAD"));
    gitIn(repo, "remote", "set-url", "origin", mockGitUrl);
    await fs.writeFile(path.join(repo, "app.ts"), "export const v = 2.5;\n");
    await refreshGit(side, "Refresh branch compare");
    await side.getByRole("button", { name: "Stage Files", exact: true }).click();
    await composer.fill("Commit with remote failure");
    await side.getByRole("button", { name: "More Git actions" }).click();
    await page.getByRole("menuitem", { name: "Commit & Push", exact: true }).click();
    await side.getByRole("alert").getByText(/Committed .* but push failed/).waitFor();
    await side.locator(".rs-error-reason").getByText("The remote server denied this request due to insufficient permissions.").waitFor();
    await side.getByText("Git output", { exact: true }).click();
    await side.locator(".rs-error-detail").filter({ hasText: "403" }).waitFor();
    assert.notEqual(gitIn(repo, "rev-parse", "HEAD"), initialHead);
    assert.equal(Number(gitIn(repo, "rev-list", "--count", "HEAD")), initialCount + 1);
    assert.equal(await composer.inputValue(), "");
    assert.equal(await side.getByRole("button", { name: /Fix with AI/ }).count(), 0);
    assert.equal(await side.getByText(/token-secret/).count(), 0);

    mockStatus = 401;
    await side.getByRole("button", { name: "Push", exact: true }).click();
    await side.getByRole("alert").getByText("Authentication failed for remote. Check your credentials or token permissions.").waitFor();
    assert.equal(await side.getByText(/token-secret/).count(), 0);

    gitIn(repo, "remote", "set-url", "origin", bare);
    await refreshGit(side, "Refresh branch compare");
    await side.getByRole("button", { name: "Push", exact: true }).click();
    const remoteHead = () => execFileSync("git", ["--git-dir", bare, "rev-parse", "refs/heads/main"], { encoding: "utf8" }).trim();
    for (let attempt = 0; attempt < 30 && remoteHead() !== gitIn(repo, "rev-parse", "HEAD"); attempt++) {
      await page.waitForTimeout(100);
    }
    assert.equal(Number(gitIn(repo, "rev-list", "--count", "HEAD")), initialCount + 1);
    assert.equal(remoteHead(), gitIn(repo, "rev-parse", "HEAD"));

    await fs.writeFile(path.join(repo, "app.ts"), "export const v = 2.6;\n");
    await refreshGit(side, "Refresh branch compare");
    await side.getByRole("button", { name: "Stage Files", exact: true }).click();
    await composer.fill("Local work before remote advance");
    await side.getByRole("button", { name: "Commit", exact: true }).click();
    await side.getByRole("button", { name: "Push", exact: true }).waitFor();
    gitIn(other, "pull", "--ff-only");
    await fs.writeFile(path.join(other, "remote.txt"), "remote change\n");
    gitIn(other, "add", "remote.txt");
    gitIn(other, "commit", "-m", "Remote advance");
    gitIn(other, "push");

    await refreshGit(side, "Refresh branch compare");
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

    await post(preview.url, "settings/set", { patch: { uiLanguage: "ru", themeMode: "light" } });
    await page.reload();
    await page.waitForFunction(() => document.documentElement.lang === "ru");
    const ruSide = page.getByRole("complementary", { name: "Правая боковая панель" });
    await ruSide.getByRole("button", { name: "Git", exact: true }).click();
    mockStatus = 403;
    await fs.writeFile(path.join(repo, "app.ts"), "export const v = 3;\n");
    await refreshGit(ruSide, "Обновить сравнение веток");
    await ruSide.getByRole("button", { name: "Добавить файлы в индекс", exact: true }).click();
    gitIn(repo, "remote", "set-url", "origin", mockGitUrl);
    await refreshGit(ruSide, "Обновить сравнение веток");
    await ruSide.getByRole("textbox", { name: "Сообщение коммита" }).fill("Тестовый коммит");
    await ruSide.getByRole("button", { name: "Другие действия Git" }).click();
    await page.getByRole("menuitem", { name: "Закоммитить и отправить", exact: true }).click();
    await ruSide.getByRole("alert").getByText(/Создан коммит .* но не удалось отправить изменения/).waitFor();
    await ruSide.locator(".rs-error-reason").getByText("Удалённый сервер отклонил запрос из-за недостатка прав.").waitFor();
    assert.equal(await ruSide.getByText(/token-secret/).count(), 0);
    await ruSide.getByText("Вывод Git", { exact: true }).waitFor();
    await ruSide.getByRole("button", { name: "Отправить", exact: true }).waitFor();
    if (process.env.REVIEW_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.REVIEW_SCREENSHOTS, "scm-permission-denied-ru-light.png") });

    assert.deepEqual(errors, [], errors.join("\n"));
    console.log("PASS: source control error handling smoke passed");
  } finally {
    if (browser) await browser.close();
    if (preview) await preview.close();
    if (mockGit) await new Promise((resolve) => mockGit.close(resolve));
    await fs.rm(dir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
