const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs/promises");
const { execFileSync } = require("node:child_process");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { connectSpaces } = require("./lib/task-navigation.cjs");
const host = "gitlab.example.test";

async function run() {
  const env = { ...process.env, GIT_ALLOW_PROTOCOL: "file", GIT_TERMINAL_PROMPT: "0", GITLAB_HOST: host };
  const preview = await startTempPreview("soviff-mr-worktree-", env, { fixture: "jira" });
  const engine = process.env.WEBKIT ? webkit : chromium;
  const b = await engine.launch();
  const page = await b.newPage({ locale: "en-US", viewport: { width: 1280, height: 755 } });
  const q = (s) => page.locator(s);
  const btn = (name, root = page) => root.getByRole("button", { name, exact: true });
  const shot = async (n) => {
    if (!process.env.SHOTS) return;
    await fs.mkdir(process.env.SHOTS, { recursive: true });
    await page.screenshot({
      path: path.resolve(process.env.SHOTS, engine.name() + "-worktree-" + n + ".png"),
      animations: "disabled",
    });
  };
  const post = async (name, data = {}) => {
    const res = await page.request.post(preview.url + "/api/" + name, { data });
    assert.ok(res.ok(), await res.text());
    return res.json();
  };
  const issues = [],
    created = [],
    diffs = [],
    sends = [];
  try {
    page.setDefaultTimeout(9000);
    page.on("pageerror", (e) => issues.push(e.message));
    const project = (await post("projects/list")).find((p) => p.id === "atlas");
    const fixturePath = await fs.realpath(project.path);
    assert.ok(fixturePath.startsWith((await fs.realpath(preview.state)) + path.sep + "demo-"));
    const git = (...args) => execFileSync("git", ["-C", project.path, ...args], { env, encoding: "utf8" }).trim();
    git("remote", "set-url", "origin", "https://" + host + "/team/atlas.git");
    const branch = "review/APP-923";
    const temp = path.join(preview.dir, "test-worktree");
    git("worktree", "add", "-q", "-b", branch, temp, "main");
    await fs.writeFile(path.join(temp, "label-view.ts"), "export const review = true;\n");
    git("-C", temp, "add", "label-view.ts");
    git(
      "-C",
      temp,
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.test",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "-qm",
      "Review fixture",
    );
    const sha = git("-C", temp, "rev-parse", "HEAD");
    git("worktree", "remove", temp);
    await post("settings/set", {
      patch: { uiLanguage: "en", themeMode: "dark", darkTheme: "github-dimmed", newWorkspaceAgent: "fake" },
    });
    page.on("request", (r) => {
      if (r.url().endsWith("/api/workspace/create")) created.push(r.postDataJSON());
      if (r.url().endsWith("/api/diff/files")) diffs.push(r.postDataJSON());
      if (r.url().endsWith("/api/thread/send") || r.url().endsWith("/api/chat/create")) sends.push(r.url());
    });
    await connectSpaces(preview.url, { Jira: "server:demo", GitLab: "work" });
    await page.route("**/api/integrations/accounts", (r) =>
      r.fulfill({
        json: { accounts: [{ id: "work", login: "alice", provider: "GitLab", host }] },
      }),
    );
    await page.route("**/api/hosted/source", (r) => r.fulfill({ json: "GitLab" }));
    let row;
    await page.route("**/api/hosted/inbox**", (r) => {
      const op = r.request().url().split("/api/hosted/inbox")[1];
      if (!op) return r.fulfill({ json: [row] });
      if (op === "/detail")
        return r.fulfill({
          json: { item: row, headRefName: row.branch, comments: [], approvals: 0, reviewers: [], checks: [] },
        });
      return r.fulfill({ status: 404 });
    });
    async function review(number, source, projectId = "atlas", repo = "team/atlas", fork = false) {
      row = {
        number,
        provider: "GitLab",
        repo,
        id: "!" + number,
        projectId,
        kind: "MR",
        title: "APP-923 · Update label view",
        branch: source,
        targetBranch: "main",
        state: "opened",
        url: "https://" + host + "/" + repo + "/-/merge_requests/" + number,
        body: "Review notes",
        author: "alex",
        headSha: number === 806 ? "b".repeat(40) : sha,
        fork,
        updated: new Date().toISOString(),
      };
      await page.goto(preview.url + "/?mr=" + number + "#screen=tasks&source=GitLab");
      await q(".gl-table-title").first().click();
      await q(".gl-new-comment").waitFor();
    }
    await review(801, "pagination");
    await btn("Open workspace").click();
    await q('[data-workspace-layout="pagination"]').waitFor();
    await page.waitForURL(/screen=workspaces.*ws=pagination.*tab=/);
    assert.ok(!page.url().includes("chat%3A"));
    assert.ok(diffs.some((req) => req.workspaceId === "pagination" && req.entityId === "diff:working"));
    await q(".combined-diff .monaco-editor").first().waitFor({ state: "attached" });
    await shot("existing");
    await review(802, branch, "", "other/unknown");
    await btn("Add project", q(".gl-review-actions")).click();
    const modal = page.getByRole("dialog");
    await modal.getByText("other/unknown !802").waitFor();
    assert.equal(await q(".nw-dialog").count(), 0);
    await shot("missing");
    await btn("Clone from URL", modal).click();
    assert.equal(
      await modal.getByLabel("Git URL", { exact: true }).inputValue(),
      "https://" + host + "/other/unknown.git",
    );
    await page.keyboard.press("Escape");
    await review(807, "pagination", "", "team/atlas");
    await btn("Add project", q(".gl-review-actions")).click();
    await btn("Open local repository", modal).click();
    await modal.getByLabel("Project folder path", { exact: true }).fill(project.path);
    await btn("Open", modal).click();
    await btn("Open workspace", modal).waitFor();
    await shot("reuse");
    await btn("Open workspace", modal).click();
    await page.waitForURL(/screen=workspaces.*ws=pagination.*tab=/);
    await q(".combined-diff .monaco-editor").first().waitFor({ state: "attached" });
    await review(803, "same-name", "atlas", "other/wrong");
    await btn("Start workspace").click();
    await modal.getByRole("alert").filter({ hasText: "does not match" }).waitFor();
    assert.ok(await btn("Create workspace", modal).isDisabled());
    await page.keyboard.press("Escape");
    await review(804, "main", "atlas", "team/atlas", true);
    await btn("Start workspace").click();
    await modal.locator(".nw-destination").getByText("mr/804", { exact: true }).waitFor();
    await page.keyboard.press("Escape");
    assert.equal(created.length, 0);
    await review(806, "feature/from-gitlab");
    await btn("Start workspace").click();
    await modal.getByText("Fetch and create", { exact: false }).first().waitFor();
    await modal.getByText(/fetch this revision/).waitFor();
    await shot("fetch");
    await btn("Cancel", modal).click();
    assert.equal(created.length, 0);
    await review(805, branch);
    await page.setViewportSize({ width: 910, height: 520 });
    await btn("Start workspace").click();
    await modal.locator(".nw-destination").getByText(branch, { exact: true }).waitFor();
    await modal.getByText("Use existing branch", { exact: false }).first().waitFor();
    assert.equal(await modal.getByRole("button", { name: "Project", exact: true }).count(), 0);
    assert.ok((await modal.getByRole("combobox", { name: "Agent", exact: true }).innerText()).includes("No agent"));
    const create = btn("Create workspace", modal);
    const rect = await create.boundingBox();
    assert.ok(rect && rect.y + rect.height <= 520);
    await shot("create");
    await btn("Advanced", modal).click();
    assert.equal(await modal.getByRole("textbox").last().inputValue(), "Review notes");
    await btn("Advanced", modal).click();
    const response = page.waitForResponse((r) => r.url().endsWith("/api/workspace/create"));
    await create.click();
    const result = await response;
    assert.ok(result.ok(), await result.text());
    const workspace = await result.json();
    assert.equal(created.length, 1);
    assert.equal(created[0].source.kind, "gitlab-mr");
    assert.equal(created[0].source.value, row.url);
    assert.equal(created[0].expectedSha, sha);
    assert.equal(created[0].projectId, "atlas");
    assert.equal(created[0].branchName, branch);
    assert.ok(!created[0].agent);
    await page.setViewportSize({ width: 1250, height: 780 });
    await q('[data-workspace-layout="' + workspace.id + '"]').waitFor();
    await page.getByText("label-view.ts", { exact: true }).first().waitFor();
    await page.waitForFunction(() => location.hash.includes("tab=") && !location.hash.includes("chat%3A"));
    assert.ok(diffs.some((req) => req.workspaceId === workspace.id && req.entityId === "diff:branch:main"));
    assert.equal(git("-C", workspace.path, "rev-parse", "HEAD"), sha);
    assert.equal(git("-C", workspace.path, "branch", "--show-current"), branch);
    assert.equal(workspace.linkedItems[0].url, row.url);
    await q(".combined-diff .monaco-editor").first().waitFor({ state: "attached" });
    await shot("created");
    await q('[data-task-source="gitlab"]').click();
    await btn("Open workspace").click();
    await q('[data-workspace-layout="' + workspace.id + '"]').waitFor();
    await q(".combined-diff .monaco-editor").first().waitFor({ state: "attached" });
    assert.equal(created.length, 1);
    assert.deepEqual(sends, []);
    assert.deepEqual(issues, []);
    console.log(
      "MR opens the matching branch changes, handles missing and mismatched projects and forks, creates the exact linked worktree without a chat",
    );
  } catch (e) {
    await shot("failure");
    console.log(
      "errors",
      issues,
      "actions",
      created.length,
      "diffs",
      diffs.slice(-4),
      "sends",
      sends,
      (await q("body").innerText()).slice(-614),
    );
    throw e;
  } finally {
    await b.close();
    await preview.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
