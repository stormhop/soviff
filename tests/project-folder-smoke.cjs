const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { post } = require("./lib/workspace-smoke.cjs");

async function smoke() {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "soviff-picker-home-"));
  let browser, preview;
  try {
    preview = await startTempPreview("soviff-picker-", {
      ...process.env,
      HOME: home,
      CODEX_HOME: path.join(home, "codex"),
      CLAUDE_CONFIG_DIR: path.join(home, "claude"),
    });
    const repo = path.join(preview.dir, "Example project");
    const plain = path.join(preview.dir, "Заметки");
    execFileSync("git", ["init", "-q", repo]);
    await fs.mkdir(path.join(repo, "src"));
    await fs.mkdir(plain);
    await post(preview.url, "settings/set", {
      patch: { onboarding: { done: true }, uiLanguage: "ru", themeMode: "system" },
    });

    browser = await (process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium).launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 880 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "platform", { value: "MacIntel" });
      Object.defineProperty(window, "webkit", { value: { messageHandlers: { external: {} } }, configurable: true });
    });
    await page.route("**/wails/runtime.js", (route) => route.fulfill({ contentType: "application/javascript", body: "" }));
    const picks = [path.join(repo, "src"), "", path.join(preview.dir, "missing"), plain, repo];
    await page.route("**/api/pick", (route) => route.fulfill({ json: picks.shift() }));
    const additions = [];
    page.on("request", (request) => {
      if (request.url().endsWith("/api/project/add")) additions.push(request.postDataJSON().path);
    });
    const button = (name) => page.getByRole("button", { name, exact: true });
    const browse = async () => {
      await page.locator(".ws-sidebar").getByRole("button", { name: "Добавить проект", exact: true }).click();
      await page.getByRole("menuitem", { name: "Выбрать папку…", exact: true }).click();
    };
    await page.goto(preview.url);
    const welcome = page.locator("section").filter({ has: page.getByRole("heading", { name: "Soviff", exact: true }) }).last();
    await welcome.getByText("Начните чат или добавьте проект.", { exact: true }).waitFor();
    await welcome.getByRole("button", { name: "Новый чат без проекта", exact: true }).waitFor();
    assert.equal(await button("Создать рабочее дерево").count(), 0);
    await page.locator(".shell-history").waitFor();
    await page.locator(".shell-status").waitFor();
    assert.equal(await page.locator(".shell-header .workspace-limits").count(), 0);
    if (process.env.REVIEW_SCREENSHOTS) {
      await fs.mkdir(process.env.REVIEW_SCREENSHOTS, { recursive: true });
      for (const theme of ["light", "dark"]) {
        await page.emulateMedia({ colorScheme: theme });
        await page.waitForFunction((dark) => document.documentElement.classList.contains("dark") === dark, theme === "dark");
        await page.screenshot({ path: path.join(process.env.REVIEW_SCREENSHOTS, "welcome-ru-" + theme + ".png") });
      }
    }
    await welcome.getByRole("button", { name: "Добавить проект", exact: true }).click();
    await button("Существующий проект или папка").click();
    const project = page.locator(".ws-project[data-current]");
    await project.filter({ hasText: "Example project" }).waitFor();
    await page.locator(".shell-history").waitFor();
    await page.locator(".shell-status").waitFor();
    assert.equal(await page.locator(".shell-header .workspace-limits").count(), 0);
    assert.deepEqual(additions, [await fs.realpath(repo)]);

    await Promise.all([page.waitForResponse("**/api/pick"), browse()]);
    await browse();
    await page.getByRole("dialog").getByRole("alert").waitFor();
    assert.equal(additions.length, 1);
    await button("Обзор…").click();
    await project.filter({ hasText: "Заметки" }).waitFor();
    await assert.rejects(fs.access(path.join(plain, ".git")), { code: "ENOENT" });
    await browse();
    await project.filter({ hasText: "Example project" }).waitFor();
    assert.deepEqual(additions, [await fs.realpath(repo), await fs.realpath(plain)]);
    assert.equal(picks.length, 0);
    assert.deepEqual(errors, []);
    console.log("Welcome, native picker, cancellation, retry, plain folders and reopening passed.");
  } finally {
    await browser?.close();
    await preview?.close();
    await fs.rm(home, { recursive: true, force: true });
  }
}

smoke().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
