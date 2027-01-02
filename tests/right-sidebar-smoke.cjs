const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFileSync, spawn } = require("node:child_process");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview, freePort } = require("./lib/temp-preview.cjs");

async function smoke() {
  const home = await fs.mkdtemp(path.join(require("node:os").tmpdir(), "soviff-sidebar07-home-"));
  const sessions = path.join(home, ".codex", "sessions", "2026", "12", "04");
  await fs.mkdir(sessions, { recursive: true });
  const line = (type, payload) => JSON.stringify({ timestamp: "2026-12-04T10:00:00Z", type, payload });
  await fs.writeFile(
    path.join(sessions, "rollout-imported.jsonl"),
    [
      line("session_meta", { id: "cx-imported", cwd: "/elsewhere/project", timestamp: "2026-12-04T10:00:00Z" }),
      line("response_item", { type: "message", role: "user", content: [{ type: "input_text", text: "Imported Codex task" }] }),
      line("response_item", { type: "message", role: "assistant", content: [{ type: "output_text", text: "Done." }] }),
    ].join("\n") + "\n",
  );
  const preview = await startTempPreview("soviff-sidebar07-", { ...process.env, HOME: home });
  let browser, server;
  try {
    const repo = path.join(preview.dir, "notebook"),
      remote = path.join(preview.dir, "remote.git");
    const git = (...args) =>
      execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });
    execFileSync("git", ["init", "--bare", "-q", remote]);
    execFileSync("git", ["init", "-b", "main", "-q", repo]);
    git("config", "user.name", "Workspace");
    git("config", "user.email", "workspace@example.test");
    git("remote", "add", "origin", remote);
    await fs.writeFile(
      path.join(repo, "README.md"),
      "# Notebook\nWorkspace notes\n",
    );
    git("add", ".");
    git("commit", "-qm", "Start notebook");
    git("push", "-qu", "origin", "main");
    await fs.writeFile(path.join(repo, "notes.md"), "Searchable notes\n");
    const port = await new Promise((resolve) => {
      const s = require("node:net")
        .createServer()
        .listen(0, "127.0.0.1", () => {
          const p = s.address().port;
          s.close(() => resolve(p));
        });
    });
    server = spawn(
      "python3",
      ["-m", "http.server", String(port), "--bind", "127.0.0.1"],
      { cwd: repo, stdio: "ignore" },
    );
    browser = await (process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium).launch();
    const page = await browser.newPage({
      locale: "en-US",
      viewport: { width: 1440, height: 900 },
    });
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    const post = async (op, data) => {
      const r = await page.request.post(preview.url + "/api/" + op, { data });
      assert.equal(r.status(), 200, await r.text());
      return r.json();
    };
    const project = await post("project/add", { path: repo });
    const [w] = await post("workspaces/list", { projectId: project.id });
    const chat = await post("chat/create", {
      workspaceId: w.id,
      title: "Review notebook",
    });
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
        write: async ([item]) => { window.copiedPath = await (await item.getType("text/plain")).text(); },
        writeText: async value => { window.copiedPath = value; },
      } });
    });
    await page.goto(
      preview.url + "/#screen=workspaces&ws=" + w.id + "&tab=chat:" + chat.id,
    );
    const side = page.getByRole("complementary", { name: "Right sidebar" }),
      button = (name) => side.getByRole("button", { name, exact: true });
    await button("Files").click();
    await button("README.md").waitFor();
    assert.equal(await side.locator(".rs-files .rs-scroll").evaluate(el => getComputedStyle(el).isolation), "isolate");
    const fileSheet = side.locator(".rs-panels .rs-files");
    const fileSheetStyle = await fileSheet.evaluate(el => {
      const style = getComputedStyle(el);
      return [style.borderRadius, style.backgroundColor, style.boxShadow];
    });
    assert.deepEqual(fileSheetStyle, ["0px", "rgba(0, 0, 0, 0)", "none"], "files lie on the window frame");
    const provider = (await post("settings/get", {})).provider;
    const defaultProvider = provider === "antigravity" ? "Antigravity" : provider || "Unknown agent";
    await page.locator('.workspace-tab[data-kind="agent-session"][data-active="true"]').getByRole("img", {name: defaultProvider, exact: true}).waitFor();
    await page.locator(".ws-chat[aria-current]").getByRole("img", {name: defaultProvider, exact: true}).waitFor();
    async function shot(name) {
      if (!process.env.REVIEW_SCREENSHOTS) return;
      await fs.mkdir(process.env.REVIEW_SCREENSHOTS, { recursive: true });
      for (const [width, height] of [
        [1440, 900],
        [1180, 800],
      ]) {
        await page.setViewportSize({ width, height });
        for (const theme of ["dark", "light"]) {
          await page.evaluate((t) => {
            document.documentElement.classList.toggle("dark", t === "dark");
            document.documentElement.dataset.theme = t;
          }, theme);
          await page.screenshot({
            path: path.join(
              process.env.REVIEW_SCREENSHOTS,
              name + "-" + theme + "-" + width + ".png",
            ),
            animations: "disabled",
          });
        }
      }
      await page.setViewportSize({ width: 1440, height: 900 });
    }
    await shot("explorer");
    await button("More Explorer Actions").click();
    await page.getByRole("menuitem", {name: "New File", exact: true}).click();
    await side.getByLabel("File path").fill("scratch.txt");
    await button("Save").click();
    const row = (p) => side.locator(".rs-row").filter({ hasText: p }).first();
    await row("scratch.txt").click({ button: "right" });
    await page.getByRole("menuitem", {name: "Rename", exact: true}).click();
    await side.getByLabel("File path").fill("renamed.txt");
    await button("Save").click();
    await row("renamed.txt").click({ button: "right" });
    await page.getByRole("menuitem", {name: "Delete", exact: true}).click();
    await button("Move to Trash").click();
    await row("renamed.txt").waitFor({ state: "detached" });
    await button("Find files").click();
    await button("Search file contents").click();
    const searchHint = side.getByText("Type to search in files", { exact: true });
    const contentSearch = side.getByRole("searchbox", { name: "Search file contents" });
    await searchHint.waitFor();
    await shot("explorer-contents");
    const searches = [];
    const captureSearch = request => {
      if (request.url().endsWith("/api/fs/search")) searches.push(request.postDataJSON().query);
    };
    page.on("request", captureSearch);
    await contentSearch.pressSequentially("Searchable", { delay: 20 });
    await side.locator(".explorer-search-match", { hasText: "Searchable notes" }).waitFor();
    await searchHint.waitFor({ state: "hidden" });
    await contentSearch.fill("");
    await searchHint.waitFor();
    await contentSearch.fill("Searchable");
    await side.locator(".explorer-search-match", { hasText: "Searchable notes" }).waitFor();
    await page.waitForTimeout(200);
    page.off("request", captureSearch);
    assert.deepEqual(searches, ["Searchable"]);
    await contentSearch.fill("");
    await searchHint.waitFor();
    await button("Git").click();
    await button("Switch branch: main").click();
    const branches = page.locator(".scm-branches");
    const branch = branches.getByRole("option", { name: "main", exact: true });
    await branch.waitFor();
    assert.ok((await branches.boundingBox()).width < (await side.boundingBox()).width);
    assert.ok((await branch.boundingBox()).height <= 26);
    assert.equal(await branch.evaluate(el => getComputedStyle(el).fontSize), "11px");
    await shot("git-branches");
    await branch.click();
    await branches.waitFor({ state: "hidden" });
    await button("More source control actions").click();
    await page.getByRole("menuitemcheckbox", { name: "Git details" }).click();
    await button("Stage Files").waitFor();
    const relative = ".review/nested/note.md";
    await fs.mkdir(path.join(repo, ".review", "nested"), { recursive: true });
    await fs.writeFile(path.join(repo, relative), "# Note\n");
    const changed = side.locator('[data-file="' + relative + '"] .rs-path');
    const fileMenu = page.getByRole("menu");
    for (const [label, expected] of [["Copy Relative Path", relative], ["Copy Path", path.join(w.path, relative)]]) {
      await changed.click({ button: "right" });
      if (process.env.REVIEW_SCREENSHOTS && label === "Copy Relative Path") {
        await fileMenu.waitFor();
        await page.screenshot({path: path.join(process.env.REVIEW_SCREENSHOTS, "changed-file-menu.png"), animations: "disabled"});
      }
      await fileMenu.getByRole("menuitem", { name: label, exact: true }).click();
      assert.equal(await page.evaluate(() => window.copiedPath), expected);
    }
    await changed.click({ button: "right" });
    await fileMenu.getByRole("menuitem", { name: "Open in File Explorer" }).click();
    await side.locator('[data-path="' + relative + '"][data-selected="true"]').waitFor();
    await button("Git").click();
    await changed.click({ button: "right" });
    await fileMenu.getByRole("menuitem", { name: "Open Markdown Preview" }).click();
    await page.locator('.file-editor:visible [aria-label="Copy path ' + relative + '"]').waitFor();
    await page.locator('.workspace-tab[data-active="true"] .tab-close').click();
    await fs.rm(path.join(repo, ".review"), { recursive: true });
    await changed.waitFor({ state: "detached" });
    await button("notes.md").click();
    await page.locator('.workspace-tab[data-kind="diff"]').getByRole("tab", { name: "notes.md", exact: true }).waitFor();
    await page.locator("[data-file-diff]:visible .view-line").first().waitFor();
    await shot("source-control");
    await button("Stage Files").click();
    const commitMessage = "Add notes\n\nInclude the notebook guide.";
    await side.getByRole("textbox", { name: "Commit message", exact: true }).fill(commitMessage);
    const commitStyle = await side.locator(".scm-composer textarea").evaluate(el => {
      const style = getComputedStyle(el);
      return [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth, style.borderRadius];
    });
    assert.deepEqual(commitStyle, ["0px", "0px", "0px", "0px", "0px"]);
    const commitBlock = await side.locator(".scm-composer").evaluate(el => {
      const surface = (node) => getComputedStyle(node).backgroundColor;
      const probe = document.createElement("i");
      probe.style.background = "var(--workspace-body)";
      el.append(probe);
      const body = surface(probe);
      probe.remove();
      return [getComputedStyle(el).borderRadius, surface(el) === body, surface(el.querySelector("textarea"))];
    });
    assert.deepEqual(commitBlock, ["12px", true, "rgba(0, 0, 0, 0)"], "the commit block is a single sheet");
    await button("Commit").click();
    await button("Push").click();
    const remoteHead = () => execFileSync("git", ["--git-dir", remote, "rev-parse", "main"], { encoding: "utf8" }).trim();
    for (let i = 0; i < 80 && remoteHead() !== git("rev-parse", "HEAD").trim(); i++) await page.waitForTimeout(100);
    await side.getByRole("button", { name: "Push", exact: true, disabled: true }).waitFor();
    assert.equal(
      git("rev-parse", "HEAD").trim(),
      execFileSync("git", ["--git-dir", remote, "rev-parse", "main"], {
        encoding: "utf8",
      }).trim(),
    );
    const scmRow = (p) => side.locator('[data-file="' + p + '"]');
    await side.getByTestId("source-control-change-scope-trigger").click();
    const scopeMenu = page.getByTestId("source-control-change-scope-menu");
    await scopeMenu.getByText("Recent commits", { exact: true }).waitFor();
    assert.equal(await scopeMenu.locator(".scm-history-list").evaluate(el => getComputedStyle(el).overscrollBehaviorY), "none");
    await scopeMenu.getByRole("menuitemradio", { name: /^Add notes/ }).click();
    const commitSection = side.getByRole("region", { name: "Add notes", exact: true });
    await commitSection.getByRole("button", { name: "notes.md", exact: true }).waitFor();
    assert.equal(await side.getByRole("region", { name: "Changes", exact: true }).count(), 0);
    await button("Show all changes").click();
    await commitSection.waitFor({ state: "detached" });
    git("branch", "review-base", "HEAD~1");
    const scope = side.getByTestId("source-control-change-scope-trigger");
    await scope.click();
    await scopeMenu.getByRole("menuitem", {name: /^Compare to /}).click();
    const baseDialog = page.getByRole("dialog", {name: "Change Base Ref"});
    const baseSearch = baseDialog.getByRole("combobox");
    const reviewBase = baseDialog.getByRole("option", {name: "review-base", exact: true});
    await reviewBase.waitFor();
    assert.equal(await baseDialog.getByText("origin/main", { exact: true }).count(), 1);
    assert.equal(await baseDialog.getByRole("button", { name: "Use Primary" }).count(), 0);
    await baseSearch.fill("r");
    await reviewBase.waitFor();
    await baseSearch.fill("review-base");
    await baseDialog.getByRole("option", {name: "review-base", exact: true}).click();
    await baseDialog.waitFor({state:"hidden"});
    assert.equal(git("branch", "--show-current").trim(), "main");
    await page.reload();
    await scope.click();
    await scopeMenu.getByRole("menuitem", {name:"Compare to review-base"}).waitFor();
    await scopeMenu.getByText("Commits on this branch").waitFor();
    await page.keyboard.press("Escape");
    await button("Filter files by name").click();
    const fileFilter = side.getByRole("textbox", { name: "Filter files" });
    await fileFilter.fill("not-a-file");
    await scmRow("notes.md").waitFor({state:"hidden"});
    await fileFilter.fill("notes.md");
    await scmRow("notes.md").waitFor();
    await fileFilter.press("Escape");
    await button("Filter: notes.md").click();
    assert.equal(await fileFilter.inputValue(), "notes.md");
    await button("Clear file filter").click();
    await scope.click();
    await scopeMenu.getByRole("menuitem", {name:"Open Git Graph"}).click();
    const graph = page.getByRole("region", {name:"Git Graph", exact:true});
    await Promise.all([
      page.waitForResponse(response => response.url().endsWith("/git/graph") && response.request().postDataJSON().query === "Add notes"),
      graph.getByRole("textbox", {name:"Search commit messages"}).fill("Add notes"),
    ]);
    const graphCommit = graph.getByRole("button", {name:/Add notes/});
    const addedNotesHash = git("rev-parse", "HEAD").trim();
    for (const [label, expected] of [["Copy commit hash", addedNotesHash], ["Copy commit message", commitMessage]]) {
      await graphCommit.click({ button: "right" });
      if (process.env.REVIEW_SCREENSHOTS && label === "Copy commit message") {
        await page.getByRole("menuitem", {name: label, disabled: false}).waitFor();
        await page.screenshot({path: path.join(process.env.REVIEW_SCREENSHOTS, "commit-menu.png"), animations: "disabled"});
      }
      await page.getByRole("menuitem", { name: label, exact: true }).click();
      assert.equal(await page.evaluate(() => window.copiedPath), expected);
    }
    let explain;
    await page.route("**/api/thread/send", async route => {
      explain = route.request().postDataJSON();
      await route.fulfill({ json: await post("thread/get", { id: explain.id }) });
    });
    await graphCommit.click({ button: "right" });
    await Promise.all([
      page.waitForResponse(response => response.url().endsWith("/api/thread/send")),
      page.getByRole("menuitem", { name: "Explain changes", exact: true }).click(),
    ]);
    await page.getByRole("tab", { name: "Explain " + addedNotesHash.slice(0, 7), exact: true }).waitFor();
    assert.equal(explain.repo, w.path);
    assert.ok(explain.prompt.includes(addedNotesHash));
    await page.unroute("**/api/thread/send");
    await page.getByRole("tab", { name: "Git Graph", exact: true }).click();
    await graphCommit.click();
    await graph.getByRole("button", {name:"View commit changes"}).click();
    const commitTab = page.getByRole("tab", {name:/^Commit /});
    await commitTab.waitFor();
    await page.getByRole("button", {name:/^Close Commit /}).click();
    await scope.click();
    await scopeMenu.getByRole("menuitem", {name:"Compare to review-base"}).click();
    await baseDialog.getByRole("combobox").fill("origin/main");
    await baseDialog.getByRole("option", {name:"origin/main",exact:true}).click();
    await baseDialog.waitFor({state:"hidden"});
    assert.equal(git("branch", "--show-current").trim(), "main");
    const listing = "* first\n* second\n\nSee [docs][1].\n\n[1]: https://example.invalid\n";
    await fs.writeFile(path.join(repo, "list.md"), listing);
    await scmRow("list.md").locator(".rs-path").focus();
    await button("Open list.md").click();
    const listTab = page.getByRole("tab", { name: "list.md", exact: true });
    await listTab.waitFor();
    await page.getByRole("group", { name: "Editor view" }).getByRole("button", { name: "Rich", exact: true }).click();
    await page.locator(".rich-prose").waitFor();
    await page.waitForTimeout(1500);
    assert.equal(await page.getByLabel("Unsaved changes").count(), 0);
    assert.equal(await fs.readFile(path.join(repo, "list.md"), "utf8"), listing);
    await page.getByRole("button", { name: "Close list.md", exact: true }).click();
    await listTab.waitFor({ state: "detached" });
    await fs.rm(path.join(repo, "list.md"));
    await fs.writeFile(path.join(repo, "discard.txt"), "unpublished");
    await scmRow("discard.txt").hover();
    await button("Delete discard.txt").click();
    await button("Cancel").click();
    assert.equal(
      await fs.readFile(path.join(repo, "discard.txt"), "utf8"),
      "unpublished",
    );
    await scmRow("discard.txt").hover();
    await button("Delete discard.txt").click();
    await side
      .getByRole("alertdialog")
      .getByRole("button", { name: "Delete", exact: true })
      .click();
    await button("Delete discard.txt").waitFor({ state: "detached" });
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await button("Delete discard.txt").waitFor({ state: "attached" });
    assert.equal(await fs.readFile(path.join(repo, "discard.txt"), "utf8"), "unpublished");
    await scmRow("discard.txt").hover();
    await button("Delete discard.txt").click();
    await side.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click();
    await button("Delete discard.txt").waitFor({ state: "detached" });
    git("switch", "-qc", "topic");
    await fs.writeFile(path.join(repo, "README.md"), "topic\n");
    git("commit", "-qam", "Topic");
    git("switch", "-q", "main");
    await fs.writeFile(path.join(repo, "README.md"), "main\n");
    git("commit", "-qam", "Main");
    git("switch", "-q", "topic");
    assert.throws(() => git("rebase", "main"));
    await button("Files").click();
    await button("Git").click();
    const conflict = side.getByRole("region", { name: "Conflicts", exact: true }).locator('[data-file="README.md"]');
    await conflict.waitFor();
    const operationBanner = side.getByRole("status").filter({ hasText: "Rebase in progress" });
    await operationBanner.waitFor();
    assert.equal(await operationBanner.getByRole("button", { name: "Continue" }).isEnabled(), false);
    assert.equal(await button("Push").count(), 0);
    assert.equal(await side.getByRole("textbox", { name: "Commit message" }).count(), 0);
    await fs.writeFile(path.join(repo, "README.md"), "resolved\n");
    await conflict.click({ button: "right" });
    const [resolved] = await Promise.all([
      page.waitForResponse(response => response.url().endsWith("/api/git/index")),
      page.getByRole("menuitem", { name: "Mark as resolved", exact: true }).click(),
    ]);
    assert.ok(resolved.ok(), await resolved.text());
    assert.equal(git("ls-files", "-u", "--", "README.md").trim(), "");
    await operationBanner.getByRole("button", { name: "Continue", disabled: false }).waitFor();
    await side.getByRole("status").getByRole("button", { name: "Abort", exact: true }).click();
    await side
      .getByRole("alertdialog")
      .getByRole("button", { name: "Abort", exact: true })
      .click();
    const [aborted] = await Promise.all([
      page.waitForResponse(response => response.url().endsWith("/api/git/operation/abort")),
      button("Confirm abort").click(),
    ]);
    assert.ok(aborted.ok(), await aborted.text());
    await side.getByText(/in progress$/).waitFor({ state: "detached" });
    for (let i = 0; i < 50 && git("branch", "--show-current").trim() !== "topic"; i++) await page.waitForTimeout(100);
    assert.equal(git("branch", "--show-current").trim(), "topic");
    assert.equal(await button("Checks").count(), 0);
    assert.equal(await page.getByRole("button", { name: "Reviews and checks" }).count(), 0);
    assert.equal(await button("Ports").count(), 0);
    await page.getByRole("button", { name: /^Ports, \d+ workspace ports?$/ }).click();
    const portGroup = page.locator("section").filter({ has: page.locator('[data-port="' + port + '"]') });
    await portGroup.getByText(w.displayName, { exact: true }).waitFor();
    await shot("ports");
    await page.keyboard.press("Escape");
    await page.getByRole("navigation", { name: "Workspace panels" }).getByRole("button", { name: "History", exact: true }).click();
    const history = page.locator(".session-history");
    await history.getByRole("button", { name: /^Review notebook/ }).waitFor();
    await page.getByRole("button", { name: "Session scope" }).click();
    await page.getByRole("menuitemradio", { name: "All projects" }).click();
    await history.getByRole("button", { name: "Imported Codex task", exact: true }).waitFor();
    const otherRepo = path.join(preview.dir, "other-project");
    await fs.mkdir(otherRepo);
    const otherProject = await post("project/add", { path: otherRepo });
    const [otherWorkspace] = await post("workspaces/list", { projectId: otherProject.id });
    const otherChat = await post("chat/create", { workspaceId: otherWorkspace.id, title: "Other project chat" });
    const originalBefore = await post("thread/get", { id: chat.id });
    const otherBefore = await post("thread/get", { id: otherChat.id });
    await history.getByRole("button", { name: "Other project chat", exact: true }).waitFor();
    await history.getByRole("button", { name: "Actions for Other project chat", exact: true }).click();
    await page.getByRole("menuitem", { name: "Resume in Folder", exact: true }).click();
    await page.waitForURL(new RegExp("ws=" + otherWorkspace.id));
    await page.locator('.workspace-tab[data-kind="agent-session"][data-active="true"]').getByRole("tab", { name: "Other project chat" }).waitFor();
    await page.locator('.workspace-tab[data-active="true"]:visible .tab-close').click();
    await page.waitForURL(/#\/welcome$/);
    assert.equal(await page.locator("[data-workspace-layout]").count(), 0);
    await page.keyboard.press("Meta+Shift+t");
    await page.locator('.workspace-tab[data-kind="agent-session"][data-active="true"]').getByRole("tab", { name: "Other project chat" }).waitFor();
    await page.reload();
    await page.locator('.workspace-tab[data-kind="agent-session"][data-active="true"]').getByRole("tab", { name: "Other project chat" }).waitFor();
    await page.goto(preview.url + "/#screen=workspaces&ws=" + w.id + "&tab=chat:" + otherChat.id);
    await page.waitForURL(new RegExp("ws=" + otherWorkspace.id));
    await page.getByRole("tab", {name:"Other project chat",exact:true}).waitFor();
    const wrongLayout = await post("workspace/layout/get", {workspaceId:w.id});
    assert.ok(!wrongLayout.tabs.some(tab => tab.entityId === otherChat.id));
    const originalAfter = await post("thread/get", { id: chat.id });
    const otherAfter = await post("thread/get", { id: otherChat.id });
    for (const [before, after] of [[originalBefore, originalAfter], [otherBefore, otherAfter]]) {
      const {seq: previousCursor, ...previous} = before;
      const {seq: currentCursor, ...current} = after;
      assert.ok(currentCursor >= previousCursor);
      assert.deepEqual(current, previous);
    }
    await shot("sessions");
    const head = git("rev-parse", "HEAD").trim();
    const params = new URLSearchParams({ repo: w.path, mode: "commit", head, path: "notes.md" });
    await page.goto(preview.url + "/#/review?" + params);
    await page.locator(".combined-toolbar").waitFor();
    await page.getByLabel("Diff options").click();
    assert.equal(await page.getByLabel("Comparison", { exact: true }).innerText(), "commit:" + head);
    assert.ok(page.url().includes("ws=" + w.id));
    await page.goto(preview.url + "/#/review");
    await page.waitForURL(/[#&]screen=workspaces/);
    await page.locator(".combined-toolbar").waitFor();
    const child = await post("workspace/create", {projectId: project.id, name: "Compare in worktree", baseRef: "review-base"});
    assert.equal(child.baseRef, "review-base");
    await page.goto(preview.url + "/#screen=workspaces&ws=" + child.id);
    await side.getByRole("button", {name: "Git", exact: true}).click();
    await scope.click();
    await scopeMenu.getByRole("menuitem", {name: "Compare to review-base", exact: true}).click();
    await baseDialog.getByText("Pinned for this workspace").waitFor();
    await baseDialog.getByRole("combobox").fill("main");
    await baseDialog.getByRole("option", {name: "main", exact: true}).click();
    await baseDialog.waitFor({state: "hidden"});
    await scope.click();
    await scopeMenu.getByRole("menuitem", {name: "Compare to main", exact: true}).click();
    await baseDialog.getByRole("button", {name: "Use Primary"}).click();
    await baseDialog.waitFor({state: "hidden"});
    await scope.click();
    await scopeMenu.getByRole("menuitem", {name: "Compare to origin/main", exact: true}).waitFor();
    const updatedChild = (await post("workspaces/list", {projectId: project.id})).find(item => item.id === child.id);
    assert.equal(updatedChild.baseRef, child.baseRef);
    assert.equal(updatedChild.comparisonBaseRef, "");
    assert.equal((await post("projects/list", {})).find(item => item.id === project.id).comparisonBaseRef, "origin/main");
    const tip = git("rev-parse", "HEAD").trim();
    execFileSync("git", ["-C", repo, "update-ref", "--stdin"], {
      input: Array.from({length: 75}, (_, i) => `create refs/heads/team/issue-${100 + i} ${tip}\n`).join(""),
    });
    await scopeMenu.getByRole("menuitem", {name: "Compare to origin/main", exact: true}).click();
    const baseList = baseDialog.getByRole("listbox");
    await baseSearch.fill("team/");
    assert.equal(await baseList.evaluate(el => getComputedStyle(el).overscrollBehaviorY), "none");
    await baseList.getByRole("option", {name: "team/issue-100"}).waitFor();
    const lastOption = baseList.getByRole("option", {name: "team/issue-174"});
    assert.equal(await lastOption.count(), 0);
    await baseList.evaluate(list => { list.scrollTop = list.scrollHeight; });
    await lastOption.waitFor();
    await baseSearch.fill("");
    await baseList.getByRole("option", {name: "origin/main", exact: true}).waitFor();
    assert.equal(await baseList.evaluate(list => list.scrollTop), 0);
    await baseSearch.fill("174");
    await lastOption.waitFor();
    await page.keyboard.press("Escape");
    const longBranch = "21.0.x/APP-2815-validate-nested-context";
    execFileSync("git", ["-C", child.path, "checkout", "-qb", longBranch]);
    await button("More source control actions").click();
    await page.getByRole("menuitemcheckbox", { name: "Git details" }).click();
    for (const width of [286, 420]) {
      await page.evaluate((value) => localStorage.setItem("hk-dock-w", String(value)), width);
      await page.reload();
      const current = side.getByRole("button", { name: "Switch branch: " + longBranch, exact: true });
      await current.waitFor();
      const label = await current.locator("span").evaluate((el) => ({ shown: el.clientWidth, full: el.scrollWidth }));
      console.log("Branch label", width, JSON.stringify(label));
      if (width === 420) assert.ok(label.full <= label.shown, JSON.stringify(label));
      await current.hover();
      await page.getByRole("tooltip").filter({ hasText: longBranch }).waitFor();
      await shot("git-long-branch-" + width);
      await page.mouse.move(0, 0);
    }
    assert.deepEqual(errors, []);
  } finally {
    server?.kill();
    await browser?.close();
    await preview.close();
    await fs.rm(home, { recursive: true, force: true });
  }
}
smoke().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
