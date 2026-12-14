const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { openChat, post } = require("./lib/workspace-smoke.cjs");
const { execFileSync } = require("node:child_process");
const playwright = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function main() {
  const preview = await startTempPreview("soviff-graph-");
  const repo = path.join(preview.dir, "graph-repository");
  let browser;
  try {
    execFileSync("git", ["init", "-qb", "main", repo]);
    const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" }).trim();
    git("config", "user.name", "Graph Test");
    git("config", "user.email", "graph@example.test");
    await fs.writeFile(path.join(repo, "README.md"), "first\n");
    git("add", ".");
    git("commit", "--date=2020-12-11T12:00:00Z", "-qm", "Initial commit");
    const first = git("rev-parse", "HEAD");
    git("switch", "-qc", "feature/длинное-название-ветки");
    await fs.writeFile(path.join(repo, "README.md"), "second\n");
    git("commit", "-qam", "Добавили длинное русское сообщение коммита",
      "-m", "Проверка прокрутки описания и перехода к файлам.\n\n".repeat(48));
    const featureHash = git("rev-parse", "HEAD");
    git("switch", "-q", "main");
    await fs.writeFile(path.join(repo, "notes.md"), "parallel\n");
    git("add", ".");
    git("commit", "-qm", "Parallel history");
    git("merge", "-q", "--no-edit", "feature/длинное-название-ветки");

    browser = await (process.env.REVIEW_BROWSER === "webkit" ? playwright.webkit : playwright.chromium).launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: "ru-RU" });
    await page.addInitScript(() => localStorage.setItem("soviff.uiLanguage", "ru"));
    page.setDefaultTimeout(9000);
    const faults = [];
    page.on("pageerror", (error) => faults.push(error.message));
    await post(preview.url, "settings/set", { patch: { uiLanguage: "ru", themeMode: "system" } });
    await openChat(page, preview.url, repo);
    const sidebar = page.locator(".right-sidebar");
    const graph = page.getByRole("region", { name: "Граф Git", exact: true });
    const details = graph.locator(".git-graph-details");
    const button = name => graph.getByRole("button", { name, exact: true });
    const screenshots = process.env.REVIEW_SCREENSHOTS;
    async function shot(name) {
      if (!screenshots) return;
      await fs.mkdir(screenshots, { recursive: true });
      await graph.screenshot({ path: path.join(screenshots, name + ".png"), animations: "disabled" });
    }
    await page.route("**/api/git/graph", route => route.fulfill({
      status: 500, json: { error: "Cannot read history" },
    }));
    await sidebar.getByRole("button", { name: "Git", exact: true }).click();
    await sidebar.getByRole("button", { name: "Другие действия управления версиями" }).click();
    await page.getByRole("menuitem", { name: "Открыть граф Git" }).click();
    await graph.getByRole("alert").getByText("Cannot read history").waitFor();
    assert.equal(await graph.getByText("Коммитов пока нет").count(), 0);
    await page.unroute("**/api/git/graph");
    await button("Повторить").click();
    const feature = "Добавили длинное русское сообщение коммита";
    const filter = graph.getByRole("textbox", { name: "Поиск по сообщениям коммитов" });
    await button(feature).waitFor();
    await page.route("**/api/diff/files", route => route.fulfill({
      status: 500, json: { error: "File list unavailable" },
    }));
    await button(feature).click();
    await details.getByRole("alert").getByText("File list unavailable").waitFor();
    await page.unroute("**/api/diff/files");
    await button("Повторить").click();
    await details.getByText("README.md", { exact: true }).waitFor();
    const detailScroll = details.locator(".git-graph-detail-scroll");
    const overscrollY = el => getComputedStyle(el).overscrollBehaviorY;
    assert.equal(await detailScroll.evaluate(overscrollY), "none");
    assert.equal(await graph.locator(".git-graph-table > .scrollbar-sleek").evaluate(overscrollY), "none");
    await detailScroll.evaluate(el => { el.scrollTop = 470; });
    const offset = () => detailScroll.evaluate(el => el.scrollTop);
    assert.equal(await offset(), 470);
    await button("Создать ветку").click();
    await graph.getByLabel("Название ветки").waitFor();
    assert.equal(await details.locator("form").evaluate(overscrollY), "none");
    assert.equal(await offset(), 470);
    await page.keyboard.press("Escape");
    await graph.getByLabel("Название ветки").waitFor({ state: "hidden" });
    assert.equal(await offset(), 470);
    await detailScroll.focus();
    await page.keyboard.press("ArrowDown");
    await details.getByRole("heading", { name: feature }).waitFor();
    await detailScroll.evaluate(el => { el.scrollTop = 0; });
    for (const scheme of ["dark", "light"]) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.locator("html." + scheme).waitFor();
      for (const width of [1440, 1180, 840]) {
        await page.setViewportSize({ width, height: 900 });
        const { box, table, pane } = await graph.evaluate(async root => {
          await document.fonts.ready;
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          return {
            box: root.getBoundingClientRect().toJSON(),
            table: root.querySelector(".git-graph-table").getBoundingClientRect().toJSON(),
            pane: root.querySelector(".git-graph-details").getBoundingClientRect().toJSON(),
          };
        });
        if (box.width < 700) assert.ok(pane.y >= table.bottom - 1);
        else assert.ok(pane.x >= table.right - 1);
        assert.equal(await graph.locator(".git-graph-table, .git-graph-details, .git-graph-row, .git-graph-row time").evaluateAll(
          elements => elements.every(element => element.scrollWidth <= element.clientWidth + 1)), true);
        assert.equal(await graph.evaluate(el => {
          const header = el.querySelector(".git-graph-heading");
          const row = el.querySelector(".git-graph-row");
          return getComputedStyle(header).gridTemplateColumns === getComputedStyle(row).gridTemplateColumns;
        }), true);
        await shot("git-graph-" + scheme + "-" + width);
      }
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await filter.fill(feature);
    await button("Initial commit").waitFor({ state: "hidden" });
    await button(first.slice(0, 7)).click();
    await graph.getByRole("heading", { name: "Initial commit" }).waitFor();
    await button("Создать ветку").press("Enter");
    const branch = graph.getByLabel("Название ветки");
    await branch.fill("bad branch");
    await button("Подтвердить").click();
    await graph.getByRole("alert").filter({ hasText: "Недопустимое название ветки" }).waitFor();
    assert.equal(await branch.inputValue(), "bad branch");
    await branch.fill("smoke-created-branch");
    await button("Подтвердить").click();
    await branch.waitFor({ state: "hidden" });
    assert.equal(git("branch", "--show-current"), "smoke-created-branch");
    assert.equal(git("rev-parse", "HEAD"), first);
    const selectCommit = async id => {
      await filter.fill(id);
      await graph.locator('[data-commit-id="' + id + '"] button').click();
    };
    const confirmAction = async label => {
      await button(label).click();
      await button("Подтвердить").click();
      await button("Подтвердить").waitFor({ state: "hidden" });
    };
    await selectCommit(featureHash);
    await confirmAction("Cherry-pick");
    assert.equal(git("show", "HEAD:README.md"), "second");
    await selectCommit(git("rev-parse", "HEAD"));
    await confirmAction("Откатить коммит");
    assert.equal(git("show", "HEAD:README.md"), "first");
    let releaseRefresh;
    const refresh = new Promise(resolve => { releaseRefresh = resolve; });
    await page.route("**/api/git/graph", async route => {
      if (route.request().postDataJSON().query === first) await refresh;
      await route.continue();
    });
    try {
      await selectCommit(first);
      await graph.getByRole("heading", { name: "Initial commit" }).waitFor();
      assert.equal(await button("Переключиться на коммит").isDisabled(), true);
    } finally {
      releaseRefresh();
    }
    await confirmAction("Переключиться на коммит");
    await page.unroute("**/api/git/graph");
    assert.equal(git("branch", "--show-current"), "");
    assert.equal(git("rev-parse", "HEAD"), first);

    const row = (id, subject) => ({
      id, subject, parentIds: [], author: "Test", authorEmail: "test@example.test", timestamp: 1700000000000,
    });
    let delayed;
    const pending = new Promise(resolve => { delayed = resolve; });
    await page.route("**/api/git/graph", async route => {
      const { offset, query } = route.request().postDataJSON();
      if (query !== "pages") return route.continue();
      if (offset > 0) await pending;
      await route.fulfill({ json: {
        commits: [offset ? row("b".repeat(40), "Stale result") : row("a".repeat(40), "First page")],
        hasMore: !offset, head: "", branch: "",
      } });
    });
    await filter.fill("pages");
    await button("First page").waitFor();
    const requested = page.waitForRequest(request =>
      request.url().endsWith("/api/git/graph") && request.postDataJSON().offset === 1);
    await button("Загрузить ещё").click();
    await requested;
    await filter.fill("Parallel history");
    await button("Parallel history").waitFor();
    delayed();
    await page.unrouteAll({ behavior: "wait" });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await graph.locator(".git-graph-row").count(), 1);
    assert.deepEqual(faults, []);
    console.log("Graph errors, commit scrolling, responsive history, navigation and actions after refresh passed");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

main().catch((error) => {
  process.stderr.write(String(error.stack || error) + "\n");
  process.exitCode = 1;
});
