const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { execFileSync } = require("node:child_process");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke(engine) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "soviff-panel-home-"));
  const preview = await startTempPreview("soviff-scm-panel-", { ...process.env, HOME: home });
  let browser;
  try {
    const repo = path.join(preview.dir, "notebook");
    execFileSync("git", ["init", "-qb", "main", repo]);
    const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" }).trim();
    git("config", "user.name", "Workspace");
    git("config", "user.email", "workspace@example.test");
    await fs.mkdir(path.join(repo, "src"), { recursive: true });
    const text = (name, value) => fs.writeFile(path.join(repo, name), value + "\n");
    await text("src/app.ts", 'export const version = "initial"');
    git("add", ".");
    git("commit", "-qm", "Start notebook");
    git("switch", "-qc", "feature");
    await text("src/app.ts", 'export const version = "committed"');
    git("commit", "-qam", "Update the version");
    git("switch", "-q", "main");
    await text("notes.md", "# Release notes");
    git("add", ".");
    git("commit", "-qm", "Write release notes");
    git("switch", "-q", "feature");
    await text("src/app.ts", 'export const version = "working"');
    await fs.mkdir(path.join(repo, "assets/icons"), { recursive: true });
    await text("assets/icons/logo.json", "{}");
    await fs.mkdir(path.join(repo, "records"));
    await Promise.all(
      Array.from({ length: 320 }, (_, i) =>
        text("records/item-" + String(i).padStart(3, "0") + ".txt", "record " + i),
      ),
    );
    browser = await engine.launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: "en-US" });
    await page.addInitScript(() => localStorage.setItem("soviff.uiLanguage", "en"));
    page.setDefaultTimeout(18000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const post = async (op, data) => {
      const response = await page.request.post(preview.url + "/api/" + op, { data });
      assert.ok(response.ok(), await response.text());
      return response.json();
    };
    await post("settings/set", { patch: { uiLanguage: "en" } });
    const project = await post("project/add", { path: repo });
    const [ws] = await post("workspaces/list", { projectId: project.id });
    const review = await post("chat/create", { workspaceId: ws.id, title: "Review changes" });
    await post("chat/create", { workspaceId: ws.id, title: "Earlier discussion" });
    const tab = { id: "chat:" + review.id, contentType: "agent-session", entityId: review.id, worktreeId: ws.id,
      groupId: "main", createdAt: Date.now(), label: review.title, sortOrder: 0 };
    await post("workspace/layout/set", {
      workspaceId: ws.id,
      layout: { tabs: [tab], root: { type: "leaf", groupId: "main" }, activeGroupId: "main",
        groups: [{ id: "main", worktreeId: ws.id, activeTabId: tab.id, tabOrder: [tab.id] }] },
    });
    await page.goto(preview.url + "/#screen=workspaces&ws=" + ws.id);
    const side = page.getByRole("complementary", { name: "Right sidebar" });
    const button = (name) => side.getByRole("button", { name, exact: true });
    await button("Git").click();
    const changes = side.getByRole("region", { name: "Changes", exact: true });
    const folder = changes.getByRole("button", { name: "assets/icons", exact: true });
    const logo = changes.locator('[data-file="assets/icons/logo.json"]');
    await button("View as tree").click();
    await folder.waitFor();
    assert.equal(await folder.getAttribute("aria-expanded"), "true");
    assert.equal(await folder.locator(".scm-folder-count").innerText(), "1");
    assert.equal(await changes.locator('[data-folder="records"] .scm-folder-count').innerText(), "320");
    assert.equal(await logo.locator(".rs-dir").count(), 0);
    const icon = await logo.locator(".scm-file-icon").boundingBox();
    const parentIcon = await folder.locator("svg").last().boundingBox();
    assert.equal(icon.x - parentIcon.x, 12);
    await folder.press("ArrowLeft");
    await logo.waitFor({ state: "detached" });
    await button("View as list").click();
    await logo.locator(".rs-dir").waitFor();
    await button("View as tree").click();
    assert.equal(await folder.getAttribute("aria-expanded"), "false");
    await button("Filter files by name").click();
    await side.getByLabel("Filter files", { exact: true }).fill("logo.json");
    await logo.waitFor();
    await button("Clear file filter").click();
    await logo.waitFor({ state: "detached" });
    await folder.press("ArrowRight");
    await logo.waitFor();
    await button("View as list").click();
    await button("More source control actions").click();
    await page.getByRole("menuitemcheckbox", { name: "Git details" }).click();
    await side.getByLabel("Ahead of main", { exact: true }).waitFor();
    assert.equal(await side.getByLabel("Behind main", { exact: true }).innerText(), "↓1");
    const commit = side.getByRole("region", { name: "Committed on Branch" });
    const composer = side.getByLabel("Commit message", { exact: true });
    await composer.waitFor();
    assert.ok(await composer.isDisabled());
    assert.equal(await composer.getAttribute("placeholder"), "Stage at least one file to commit");
    if (process.env.REVIEW_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.REVIEW_SCREENSHOTS, "commit-locked.png") });
    const row = changes.locator("[data-file]").first();
    await row.hover();
    await row.getByRole("button", { name: /^Stage / }).click();
    await composer.fill("Draft for feature");
    const stagedRow = side.getByRole("region", { name: "Staged Changes" }).locator("[data-file]").first();
    await stagedRow.hover();
    await stagedRow.getByRole("button", { name: /^Unstage / }).click();
    await stagedRow.waitFor({ state: "detached" });
    assert.ok(await composer.isDisabled());
    await button("Files").click();
    await button("Find files").click();
    await side.getByRole("searchbox", { name: "Find files" }).fill("logo.json");
    await button("logo.json assets/icons")
      .or(side.locator('[data-path="assets/icons/logo.json"]'))
      .first()
      .waitFor();
    await button("Search file contents").click();
    const contentSearch = side.getByRole("searchbox", { name: "Search file contents" });
    await contentSearch.fill("RECORD 319");
    const result = side.locator('.explorer-search-match[data-path="records/item-319.txt"]', { hasText: "record 319" });
    await result.waitFor();
    await button("Match Case").click();
    await side.getByText("No matches", { exact: true }).waitFor();
    await button("Match Case").click();
    await result.waitFor();
    await button("Match Whole Word").click();
    await button("Use Regular Expression").click();
    await contentSearch.fill("record 3[1]9");
    await result.waitFor();
    await button("Search filters").click();
    await side.getByLabel("Files to exclude").fill("records/**");
    await side.getByText("No matches", { exact: true }).waitFor();
    await side.getByLabel("Files to exclude").fill("");
    await side.getByLabel("Files to include").fill("records/*.txt");
    await result.waitFor();
    await button("Git").click();
    assert.equal(await composer.inputValue(), "Draft for feature");
    await page.reload();
    await composer.waitFor();
    assert.equal(await composer.inputValue(), "Draft for feature");
    const scroller = side.locator(".scm-scroll");
    assert.equal(await scroller.evaluate(el => getComputedStyle(el).overscrollBehaviorY), "none");
    await side.getByLabel("Ahead of main", { exact: true }).waitFor();
    const messageTop = (await composer.boundingBox()).y;
    await changes.locator("[data-file]").first().hover();
    await page.mouse.wheel(0, -600);
    await scroller.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal((await composer.boundingBox()).y, messageTop);
    await scroller.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await changes.locator('[data-file="records/item-319.txt"]').waitFor();
    assert.ok((await changes.locator("[data-file]").count()) < 150);
    const branchDiff = commit.locator('[data-file="src/app.ts"] .rs-path');
    await branchDiff.click();
    const file = page.locator("[data-file-diff]:visible");
    await file
      .getByText(/committed/)
      .first()
      .waitFor();
    assert.ok(!(await file.locator(".view-lines").allTextContents()).some((t) => t.includes('"working"')));
    await commit.locator('[data-current=true][data-file="src/app.ts"]').waitFor();
    const scopes = side.getByTestId("source-control-change-scope-trigger");
    assert.ok(await scopes.isVisible());
    const scrollerBox = await scroller.boundingBox(),
      scopeBox = await scopes.boundingBox();
    assert.ok(scopeBox.y >= scrollerBox.y && scopeBox.y <= scrollerBox.y + 35);
    await scopes.click();
    const menu = page.getByTestId("source-control-change-scope-menu");
    await menu.getByRole("menuitemradio", { name: /^Update the version/ }).click();
    assert.equal(await composer.count(), 0);
    await button("Show all changes").click();
    await changes.locator('[data-file="records/item-319.txt"]').waitFor();
    assert.ok(await scroller.evaluate((el) => el.scrollTop > 0));
    await scroller.evaluate((el) => { el.scrollTop = 0; });
    await button("View as tree").click();
    await changes.getByRole("button", { name: "assets/icons", exact: true }).hover();
    await changes.getByRole("button", { name: "Stage folder assets/icons" }).click();
    const staged = side.getByRole("region", { name: "Staged Changes", exact: true });
    await staged.getByRole("button", { name: "assets/icons/logo.json", exact: true }).waitFor();
    assert.ok((await changes.boundingBox()).y < (await staged.boundingBox()).y);
    assert.equal(git("diff", "--cached", "--name-only"), "assets/icons/logo.json");
    await staged.getByRole("button", { name: "assets/icons", exact: true }).hover();
    await staged.getByRole("button", { name: "Unstage folder assets/icons" }).click();
    await staged.waitFor({ state: "detached" });
    assert.equal(git("diff", "--cached", "--name-only"), "");
    await scroller.evaluate((el) => { el.scrollTop = 0; });
    await changes.getByRole("button", { name: "assets/icons", exact: true }).click();
    assert.equal(
      await changes.getByRole("button", { name: "assets/icons/logo.json", exact: true }).count(),
      0,
    );
    await button("Filter files by name").click();
    await side.getByLabel("Filter files", { exact: true }).fill("app.ts");
    assert.equal(await changes.getByRole("button", { name: "Stage folder src", exact: true }).count(), 0);
    const savedSplit = page.waitForResponse(response => response.url().endsWith("/api/workspace/layout/set") &&
      response.request().postDataJSON().layout?.root?.type === "split" && response.ok());
    await changes.getByRole("button", { name: "src/app.ts", exact: true }).click({ modifiers: ["Alt"] });
    await savedSplit;
    assert.equal(await page.locator("[data-tab-pane]").count(), 2);
    await button("Clear file filter").click();
    await button("Git").click({ button: "right" });
    await page.getByRole("menuitemradio", { name: "Side", exact: true }).click();
    await side.locator("nav.rs-bar-side").waitFor();
    await page.reload();
    await side.locator("nav.rs-bar-side").waitFor();
    await button("View as list").waitFor();
    assert.equal(await folder.getAttribute("aria-expanded"), "false");
    await button("Git").click({ button: "right" });
    await page.getByRole("menuitemradio", { name: "Top", exact: true }).click();
    assert.deepEqual(errors, []);
    if (process.env.REVIEW_SCREENSHOTS) {
      await fs.mkdir(process.env.REVIEW_SCREENSHOTS, { recursive: true });
      await scroller.evaluate((el) => {
        el.scrollTop = 0;
      });
      await page.screenshot({
        path: path.join(process.env.REVIEW_SCREENSHOTS, "source-control-tree-" + engine.name() + ".png"),
        animations: "disabled",
      });
    }
    await page.getByRole("navigation", { name: "Workspace panels" }).getByRole("button", { name: "History", exact: true }).click();
    const history = page.locator(".session-history");
    await history.getByRole("button", { name: /^Open conversations 1$/ }).waitFor();
    await history.getByRole("button", { name: /^Closed conversations 1$/ }).waitFor();
    const historyButton = name => history.getByRole("button", {name, exact: true});
    const options = historyButton("Session History view options");
    const chat = historyButton("Review changes");
    const pick = async (menu, name) => {
      await options.click();
      await page.getByRole("menuitem", { name: menu, exact: true }).press("ArrowRight");
      await page.getByRole("menuitemradio", { name, exact: true }).click();
      await page.getByRole("menu").first().waitFor({ state: "detached" });
    };
    const checkSort = async (name) => {
      await options.click();
      await page.getByRole("menuitem", { name: "Sort", exact: true }).press("ArrowRight");
      await page.getByRole("menuitemradio", { name, exact: true, checked: true }).waitFor();
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      await page.getByRole("menu").first().waitFor({ state: "detached" });
    };
    await chat.waitFor();
    await historyButton("Earlier discussion").waitFor();
    assert.match(await history.locator("[data-history-group]:not([data-history-section])").first().innerText(), /^Today/);
    await options.click();
    await page.getByRole("menuitemcheckbox", { name: "Hide empty sessions" }).click();
    await chat.waitFor({ state: "detached" });
    await page.getByRole("menuitem", { name: "Reset view", exact: true }).click();
    await chat.waitFor();
    await pick("Group", "Agent");
    const grouping = history.getByRole("button", { name: /^Open conversations/ });
    await grouping.click();
    await chat.waitFor({ state: "detached" });
    await historyButton("Earlier discussion").waitFor();
    await grouping.click();
    await chat.waitFor();
    await pick("Sort", "Created");
    await page.reload();
    await chat.waitFor();
    await checkSort("Created");
    await history.getByRole("searchbox", { name: "Search chats" }).fill("review chan");
    await checkSort("Most relevant");
    await chat.waitFor();
    await historyButton("Clear session search").click();
    await checkSort("Created");
    await chat.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Copy Session ID" }).waitFor();
    await page.keyboard.press("Escape");
    if (process.env.REVIEW_SCREENSHOTS)
      await page.screenshot({
        path: path.join(process.env.REVIEW_SCREENSHOTS, "history-groups-" + engine.name() + ".png"),
        animations: "disabled",
      });
    await page.goto(preview.url + "/#screen=workspaces&ws=" + ws.id);
    const library = path.join(preview.dir, "library");
    execFileSync("git", ["init", "-qb", "main", library]);
    const nestedGit = (root, ...args) =>
      execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim();
    await fs.writeFile(path.join(library, "units.ts"), "export const units = 1;\n");
    nestedGit(library, "add", "units.ts");
    nestedGit(
      library,
      "-c",
      "user.name=Review",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "-qm",
      "Add units",
    );
    git("-c", "protocol.file.allow=always", "submodule", "add", "-q", library, "deps/library");
    git("commit", "-qm", "Add library");
    const checkout = path.join(repo, "deps/library");
    await fs.writeFile(path.join(checkout, "units.ts"), "export const units = 2;\n");
    await button("Git").click();
    const module = changes.locator('.scm-folder[data-file="deps/library"] .scm-folder-toggle');
    await module.waitFor();
    assert.equal(await module.getAttribute("aria-label"), "deps/library");
    assert.equal(await module.innerText(), "library");
    await module.click();
    const child = changes.getByRole("button", { name: "deps/library/units.ts", exact: true });
    await child.waitFor();
    await scroller.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await module.waitFor({ state: "detached" });
    await scroller.evaluate(el => { el.scrollTop = 0; });
    await module.waitFor();
    assert.equal(await module.getAttribute("aria-expanded"), "true");
    await child.click();
    const nestedDiff = page.locator('[data-file-diff="deps/library/units.ts"]:visible');
    await nestedDiff.locator(".modified .view-line").filter({ hasText: "units = 2" }).first().waitFor();
    assert.equal(await nestedDiff.getAttribute("data-editable"), "true");
    await child.focus();
    await button("Stage deps/library/units.ts").click();
    await button("Unstage deps/library/units.ts").waitFor();
    assert.equal(nestedGit(checkout, "diff", "--cached", "--name-only"), "units.ts");
    assert.equal(git("diff", "--cached", "--name-only"), "");
    await child.focus();
    await button("Unstage deps/library/units.ts").click();
    await button("Stage deps/library/units.ts").waitFor();
    assert.equal(nestedGit(checkout, "diff", "--cached", "--name-only"), "");
    await module.focus();
    await button("View submodule commit deps/library").click();
    const pointer = page.locator('[data-file-diff="deps/library"]:visible');
    await pointer.locator(".view-line").filter({ hasText: "Subproject commit" }).first().waitFor();
    assert.equal(await pointer.getAttribute("data-editable"), "false");
    assert.equal(await pointer.getByRole("alert").count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await preview.close();
    await fs.rm(home, { recursive: true, force: true });
  }
}
(async () => {
  for (const engine of [chromium, webkit]) await smoke(engine);
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
