const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");

async function main() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "hunklo-git-publish-"));
  const repo = path.join(dir, "source");
  const remote = path.join(dir, "team.git");
  const git = (cwd, ...args) =>
    execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trimEnd();
  const browser = await (process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium).launch();
  let worktree;
  try {
    await fs.mkdir(repo);
    await fs.mkdir(remote);
    git(repo, "init", "-b", "release/stable");
    git(repo, "config", "user.name", "Review User");
    git(repo, "config", "user.email", "review@example.invalid");
    const text = Array.from({ length: 50 }, (_, i) => `Line ${i}`).join("\n") + "\n";
    await fs.writeFile(path.join(repo, "example.txt"), text);
    git(repo, "add", "--", "example.txt");
    git(repo, "commit", "-m", "Fixture");
    git(remote, "init", "--bare");
    git(repo, "remote", "add", "team", remote);
    git(repo, "remote", "add", "personal", path.join(dir, "unused.git"));
    await fs.writeFile(path.join(repo, "user.txt"), "Already staged by the user\n");
    git(repo, "add", "--", "user.txt");
    const originalIndex = git(repo, "write-tree");
    const binary = path.join(dir, "test-agent");
    await fs.writeFile(binary, [
      "#!/usr/bin/env node",
      'const fs = require("node:fs");',
      'const source = fs.readFileSync("example.txt", "utf8");',
      'fs.writeFileSync("example.txt", source.replace("Line 3\\n", "First change\\n").replace("Line 42\\n", "Second change\\n"));',
      'fs.writeFileSync("added.txt", "New file\\n");',
      'console.log(JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "Changes ready" } }));',
    ].join("\n"), { mode: 0o700 });
    const page = await browser.newPage({ viewport: { width: 1440, height: 940 } });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    if (process.env.REVIEW_DEBUG) {
      page.on("response", async (response) => {
        if (response.url().includes("/api/git/")) {
          const body = await response.json().catch(() => null);
          console.log(response.url(), response.status(), JSON.stringify(body).slice(0, 2500));
        }
      });
    }
    const url = process.env.REVIEW_URL || "http://127.0.0.1:7421";
    async function api(operation, data) {
      const response = await page.request.post(`${url}/api/${operation}`, { data });
      assert.equal(response.status(), 200, await response.text());
      return response.json();
    }
    await api("agent/configure", { agent: { providers: [{ id: "codex", name: "Fixture CLI", kind: "codex", binary }] } });
    await page.goto(url);
    const picker = page.getByRole("dialog", { name: "Open repository" });
    await picker.waitFor();
    await picker.getByLabel("Repository path").fill(repo);
    await picker.getByRole("button", { name: "Open repository", exact: true }).click();
    const tabs = page.getByRole("navigation", { name: "Workspace tabs" });
    await page.getByLabel("Current Git branch").getByText("release/stable").waitFor();
    const isolation = page.getByLabel("Task isolation");
    assert.equal(await isolation.isChecked(), false);
    await isolation.check();
    await page.getByLabel("Agent task").fill("Prepare two changes");
    const [started] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/api/agent/start")),
      page.getByRole("button", { name: "Send task" }).click(),
    ]);
    const session = await started.json();
    worktree = session.worktreePath;
    assert.ok(worktree);
    await page.getByText("Changes ready", { exact: true }).waitFor();
    await page.getByLabel("Current Git branch").getByText(session.worktreeBranch).waitFor();
    await tabs.getByRole("button", { name: "Changes" }).click();
    await page.getByRole("button", { name: "Back to repository" }).waitFor();
    await page.locator(".file-item").filter({ hasText: "example.txt" }).click();
    const sourceFile = path.join(worktree, "example.txt");
    const editor = page.getByTestId("inline-line-editor");
    await page.getByRole("button", { name: "Edit working line 43", exact: true }).click();
    await editor.getByTestId("line-edit-end").fill("44");
    await page.waitForFunction(() =>
      document.querySelector('[data-testid="line-edit-replacement"]')?.value === "Second change\nLine 43");
    await editor.getByTestId("line-edit-replacement").fill("Second change\nWorking only");
    await mutate("edit", editor.getByTestId("line-edit-save"));
    assert.match(await fs.readFile(sourceFile, "utf8"), /Second change\nWorking only/);
    assert.equal(git(worktree, "diff", "--cached"), "");
    await page.getByRole("button", { name: "Unified diff", exact: true }).click();
    await page.getByRole("button", { name: "Edit working line 44", exact: true }).click();
    await editor.getByTestId("line-edit-replacement").fill("Draft on an old preview");
    const workBeforeExternalEdit = await fs.readFile(sourceFile, "utf8");
    await fs.writeFile(sourceFile, workBeforeExternalEdit.replace("Working only\n", "External editor\n"));
    const [rejected] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/api/git/edit")),
      editor.getByTestId("line-edit-save-stage").click(),
    ]);
    assert.ok(!rejected.ok());
    await editor.getByTestId("line-edit-error").waitFor();
    assert.equal(await editor.getByTestId("line-edit-replacement").inputValue(), "Draft on an old preview");
    assert.match(await fs.readFile(sourceFile, "utf8"), /External editor/);
    assert.equal(git(worktree, "diff", "--cached"), "");
    await editor.getByTestId("line-edit-cancel").click();
    await fs.writeFile(sourceFile, workBeforeExternalEdit);
    await page.getByTestId("open-git-workflow").click();
    const panel = page.getByTestId("git-workflow");
    const item = (mode, file) => panel.getByTestId(`git-file-${mode}`).filter({ hasText: file });
    const tab = (mode) => panel.getByTestId(`git-tab-${mode}`).click();
    async function mutate(operation, button) {
      const [response] = await Promise.all([
        page.waitForResponse((r) => r.url().endsWith(`/api/git/${operation}`)),
        button.click(),
      ]);
      assert.equal(response.status(), 200, await response.text());
    }
    await tab("unstaged");
    await item("unstaged", "example.txt").click();
    await panel.getByTestId("git-stage-hunk").nth(1).waitFor();
    if (process.env.REVIEW_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.REVIEW_SCREENSHOTS, "git-workflow.png") });
    await page.setViewportSize({ width: 940, height: 730 });
    if (process.env.REVIEW_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.REVIEW_SCREENSHOTS, "git-workflow-compact.png") });
    const initialWork = await fs.readFile(sourceFile, "utf8");
    await fs.writeFile(sourceFile, initialWork.replace("First change", "Revised first change"));
    await panel.getByTestId("git-reload").click();
    await panel.getByTestId("git-diff-preview").getByText("Revised first change", { exact: true }).waitFor();
    await fs.writeFile(sourceFile, initialWork);
    await panel.getByTestId("git-reload").click();
    await panel.getByTestId("git-diff-preview").getByText("First change", { exact: true }).waitFor();
    await mutate("index", panel.getByTestId("git-stage-hunk").first());
    assert.match(git(worktree, "diff", "--cached"), /First change/);
    assert.doesNotMatch(git(worktree, "diff", "--cached"), /Second change/);
    await tab("staged");
    await item("staged", "example.txt").click();
    await mutate("index", panel.getByTestId("git-unstage-hunk").first());
    assert.equal(git(worktree, "diff", "--cached"), "");
    await fs.writeFile(sourceFile, initialWork.replace("Line 4\n", "Adjacent working edit\n"));
    await panel.getByTestId("git-reload").click();
    await tab("unstaged");
    await item("unstaged", "example.txt").click();
    await panel.getByRole("button", { name: "Edit working line 4", exact: true }).click();
    await editor.getByTestId("line-edit-replacement").fill("First reviewed change");
    if (process.env.REVIEW_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.REVIEW_SCREENSHOTS, "line-edit.png") });
    await mutate("edit", editor.getByTestId("line-edit-save-stage"));
    assert.match(git(worktree, "diff", "--cached"), /First reviewed change/);
    assert.doesNotMatch(git(worktree, "diff", "--cached"), /Adjacent working edit|Second change|Working only/);
    await item("unstaged", "added.txt").click();
    await mutate("index", panel.getByRole("button", { name: "Stage added.txt", exact: true }));
    await tab("staged");
    await item("staged", "example.txt").click();
    await panel.getByTestId("git-diff-preview").getByText("First reviewed change", { exact: true }).waitFor();
    assert.doesNotMatch(await panel.getByTestId("git-diff-preview").innerText(), /Second change/);
    await panel.getByTestId("git-commit-message").fill("Publish selected changes\n\nLocal review complete.");
    await mutate("commit", panel.getByTestId("git-commit"));
    assert.equal(git(worktree, "log", "-1", "--format=%B"), "Publish selected changes\n\nLocal review complete.");
    assert.match(git(worktree, "diff", "--", "example.txt"), /Second change/);
    assert.equal(await panel.getByTestId("git-push-remote").inputValue(), "");
    await panel.getByTestId("git-push-remote").selectOption("team");
    await panel.getByTestId("git-push-destination").fill("review/selected");
    await mutate("push", panel.getByTestId("git-push"));
    assert.equal(git(remote, "rev-parse", "refs/heads/review/selected"), git(worktree, "rev-parse", "HEAD"));
    assert.equal(git(remote, "show", "review/selected:added.txt"), "New file");
    assert.equal(git(remote, "show", "review/selected:example.txt"), text.replace("Line 3\n", "First reviewed change\n").trimEnd());
    assert.equal(git(repo, "write-tree"), originalIndex);
    assert.equal(git(repo, "status", "--porcelain"), "A  user.txt");
    await panel.getByTestId("git-close").click();
    const folder = path.join(dir, "new project");
    await fs.mkdir(folder);
    await fs.writeFile(path.join(folder, "example.txt"), text);
    await page.locator(".repo-picker").click();
    await picker.getByLabel("Repository path").fill(folder);
    await picker.getByRole("button", { name: "Open repository", exact: true }).click();
    await picker.getByRole("button", { name: "Initialize Git and open" }).waitFor();
    assert.equal(await fs.stat(path.join(folder, ".git")).catch(() => null), null);
    await picker.getByRole("button", { name: "Initialize Git and open" }).click();
    await picker.waitFor({state: "hidden"});
    const branch = git(folder, "symbolic-ref", "--short", "HEAD");
    await page.getByLabel("Current Git branch").getByText(branch, { exact: true }).waitFor();
    git(folder, "config", "user.name", "");
    git(folder, "config", "user.email", "");
    git(folder, "config", "user.useConfigOnly", "true");
    await page.getByLabel("Agent task").fill("Prepare changes on my branch");
    const [currentStart] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/api/agent/start")),
      page.getByRole("button", { name: "Send task" }).click(),
    ]);
    const currentSession = await currentStart.json();
    assert.ok(currentSession.id && !currentSession.worktreePath);
    assert.equal(currentSession.repo, await fs.realpath(folder));
    await page.locator(".agent-status.completed").waitFor();
    await tabs.getByRole("button", { name: "Changes" }).click();
    await page.locator(".file-item").filter({ hasText: "added.txt" }).click();
    await page.getByRole("button", { name: "Edit working line 1", exact: true }).click();
    await editor.getByTestId("line-edit-replacement").fill("Reviewed project file");
    await mutate("edit", editor.getByTestId("line-edit-save-stage"));
    assert.equal(git(folder, "show", ":added.txt"), "Reviewed project file");
    await page.getByTestId("open-git-workflow").click();
    await panel.getByTestId("git-commit-message").fill("Add reviewed project file");
    assert.equal(await panel.getByTestId("git-commit").isDisabled(), true);
    await panel.getByLabel("Git author name").fill("Review Tests");
    await panel.getByLabel("Git author email").fill("review@example.invalid");
    await mutate("commit", panel.getByTestId("git-commit"));
    assert.equal(git(folder, "log", "-1", "--format=%an <%ae>"), "Review Tests <review@example.invalid>");
    assert.equal(git(folder, "config", "--local", "user.email"), "");
    await panel.getByLabel("Remote name").fill("team");
    await panel.getByLabel("Remote URL").fill(remote);
    await mutate("remote", panel.getByRole("button", { name: "Add remote" }));
    await panel.getByTestId("git-push-destination").fill("review/new-project");
    await mutate("push", panel.getByTestId("git-push"));
    assert.equal(git(remote, "show", "review/new-project:added.txt"), "Reviewed project file");
    assert.equal(git(remote, "ls-tree", "--name-only", "review/new-project"), "added.txt");
    assert.equal(git(remote, "rev-parse", "review/new-project"), git(folder, "rev-parse", "HEAD"));
    assert.deepEqual(errors, []);
    console.log("PASS: selected folder and branch, current checkout and isolated task, line edits and selective staging, initial commit, remote setup and verified push");
  } finally {
    await browser.close();
    if (worktree) git(repo, "worktree", "remove", "--force", worktree);
    await fs.rm(dir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
