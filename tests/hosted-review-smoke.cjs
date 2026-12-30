const { chooseSource, connectSpaces } = require("./lib/task-navigation.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises"),
  os = require("node:os"),
  path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
async function run() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "soviff-14-")),
    fixtures = path.resolve("apps/desktop/internal/github/testdata");
  let browser, preview;
  try {
    await fs.copyFile(path.join(fixtures, "gh"), path.join(dir, "gh"));
    await fs.chmod(path.join(dir, "gh"), 0o700);
    process.env.PATH = dir + ":" + process.env.PATH;
    process.env.FIXTURES = fixtures;
    process.env.GIT_ALLOW_PROTOCOL = "file";
    preview = await startTempPreview();
    const repo = path.join(dir, "notebook");
    execFileSync("git", ["init", "-qb", "main", repo]);
    const git = (...args) => execFileSync("git", ["-C", repo, ...args]);
    git(
      "-c",
      "user.name=Tester",
      "-c",
      "user.email=test@example.test",
      "commit",
      "--allow-empty",
      "-qm",
      "Start",
    );
    git("remote", "add", "origin", "https://github.com/example/notebook.git");
    const remote = path.join(dir, "remote.git");
    execFileSync("git", ["init", "--bare", "-q", remote]);
    git("remote", "set-url", "--push", "origin", remote);
    git("branch", "stable");
    git("-c", "user.name=Tester", "-c", "user.email=test@example.test", "commit", "--allow-empty", "-qm", "Search in every source");
    browser = await (process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium).launch();
    const page = await browser.newPage({
      locale: "en-US",
      viewport: { width: 1440, height: 900 },
    });
    page.setDefaultTimeout(10000);
    const post = async (route, data) => {
      const r = await page.request.post(preview.url + "/api/" + route, {
        data,
      });
      assert.equal(r.status(), 200, await r.text());
      return r.json();
    };
    const fake = path.join(dir, "fakeagent");
    execFileSync("go", ["build", "-o", fake, "./cmd/fakeagent"], {
      cwd: "apps/desktop",
    });
    await post("agent/configure", {
      agent: {
        providers: [
          {
            id: "fake",
            name: "Test",
            kind: "fake",
            binary: fake,
            model: "test",
          },
        ],
      },
    });
    await post("settings/set", { patch: { onboarding: { done: true }, provider: "fake" } });
    await connectSpaces(preview.url, { GitHub: "cli" });
    const p = await post("project/add", { path: repo }),
      [w] = await post("workspaces/list", { projectId: p.id });
    await page.route("**/api/hosted/source", async (r) =>
      r.request().postDataJSON().projectId === "Jira"
        ? r.fulfill({ json: "" })
        : r.continue(),
    );
    await page.route("**/api/integrations/jira/status", (r) =>
      r.fulfill({ json: { connected: false, sites: [] } }),
    );
    await page.goto(preview.url + "/#screen=workspaces&ws=" + w.id);
    const btn = (n) => page.getByRole("button", { name: n, exact: true });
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
            document.documentElement.dataset.theme = t;
            document.documentElement.classList.toggle("dark", t === "dark");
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
    await page.locator('[data-workspace-layout="' + w.id + '"]').waitFor();
    assert.equal(await page.getByLabel("Right sidebar").getByRole("button", { name: "Checks" }).count(), 0);
    assert.equal(await btn("Reviews and checks").count(), 0);
    await page
      .getByLabel("Right sidebar")
      .getByRole("button", { name: "Git", exact: true })
      .click();
    await btn("More Git actions").click();
    await page.getByRole("menuitem", { name: "Create PR", exact: true }).click();
    await page.getByRole("dialog").waitFor();
    const review = page.getByRole("dialog", { name: "New pull request" });
    await review.getByRole("button", { name: "Source branch: main" }).waitFor();
    await review.getByRole("button", { name: /^Target branch: / }).click();
    await page.getByRole("option", { name: "stable", exact: true }).click();
    await review.getByText("1 commit", { exact: true }).waitFor();
    const reviewTitle = review.getByRole("textbox", { name: /^Title/ });
    assert.equal(await reviewTitle.inputValue(), "Search in every source");
    await reviewTitle.fill("Improve task search");
    await page
      .getByLabel("Description", { exact: true })
      .fill("Search issues and pull requests in the workspace.");
    await page.getByRole("dialog").getByRole("button", { name: "Preview", exact: true }).click();
    await page.getByRole("dialog").getByText("Search issues and pull requests in the workspace.").waitFor();
    await page.getByRole("dialog").getByRole("button", { name: "Write", exact: true }).click();
    assert.equal(await page.getByLabel("Description", { exact: true }).inputValue(), "Search issues and pull requests in the workspace.");
    await shot("create-pr");
    const create = page.waitForResponse((r) =>
      r.url().endsWith("/hosted/create-pr"),
    );
    await btn("Push and create pull request").click();
    const created = await create;
    assert.equal(created.status(), 200, await created.text());
    assert.equal(
      execFileSync("git", [
        "--git-dir",
        remote,
        "rev-parse",
        "refs/heads/main",
      ]).toString(),
      git("rev-parse", "HEAD").toString(),
    );
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await page.keyboard.press("ControlOrMeta+Shift+j");
    await page.getByText("Issues", { exact: true }).first().click();
    await page
      .getByText("Search across task sources", { exact: true })
      .waitFor();
    assert.equal(await page.locator('[data-task-source="jira"]').count(), 0);
    await page.evaluate(() => { location.hash = "#screen=tasks&source=Jira"; });
    await page.getByRole("button", { name: "Connect Jira" }).waitFor();
    await chooseSource(page, "github");
    await page.getByRole("heading", {name: "GitHub", exact: true}).first().waitFor();
    await page.getByText("Issues", { exact: true }).first().click();
    const repository = page.getByRole("button", { name: /^Repository: / });
    await repository.click();
    await page.getByRole("option", { name: p.displayName, exact: true }).click();
    assert.equal(await repository.innerText(), p.displayName);
    await repository.click();
    await page.getByRole("option", { name: "All repositories", exact: true }).click();
    await shot("tasks");
    await page.keyboard.press("ControlOrMeta+J");
    await page
      .getByRole("dialog")
      .getByRole("combobox")
      .fill("Search across task sources");
    await page
      .getByRole("option").filter({ hasText: "GitHub #19" })
      .click();
    await page.getByText("Ready for review").waitFor();
    await shot("issue");
    const issue=page.locator(".issue-detail");
    assert.equal(await issue.getByRole("button", { name: /workspace/i }).count(),0);
    await issue.getByRole("button",{name:"Chat",exact:true}).click();
    const chat=page.getByRole("dialog").filter({has:page.getByLabel("Agent context")}).last();
    await chat.getByLabel("Agent context").waitFor();
    assert.equal(await chat.getByLabel("Agent context").inputValue(),"Support searching across connected **task sources**.");
    assert.equal(await chat.getByRole("button",{name:"New workspace"}).count(),0);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    const linked=await post("workspace/create",{
      projectId:p.id, name:"issue-19",source:{kind:"github",value:"https://github.com/example/notebook/issues/19"},branchName:"issue-19",runSetup:"skip"
    });
    assert.equal(linked.linkedItems[0].number,19);
    git("remote", "set-url", "origin", "https://git.example.test/team/notebook.git");
    await page.route("**/api/hosted/source", (route) => route.fulfill({ json: "GitLab" }));
    await page.route("**/api/hosted/reviews", (route) => route.fulfill({ json: [] }));
    await page.route("**/api/hosted/inbox/review/form", (route) => route.fulfill({ json: { defaultBranch: "main", templates: [], triage: true, squash: "default_on", removeSource: true } }));
    await page.route("**/api/hosted/inbox/review/compare", (route) => route.fulfill({ json: { commits: [{ sha: "a".repeat(40), message: "Work" }], total: 1, files: 1 } }));
    await page.goto(preview.url + "/#screen=workspaces&ws=" + w.id);
    await page.reload();
    await page.locator('[data-workspace-layout="' + w.id + '"]').waitFor();
    await btn("More Git actions").click();
    await page.getByRole("menuitem", { name: "Create MR", exact: true }).click();
    await page.getByRole("dialog", { name: "New merge request" }).waitFor();
    await btn("Push and create merge request").waitFor();
    await shot("create-mr");
    await page.keyboard.press("Escape");
    console.log("GitHub PR creation, issue workspace and self-hosted GitLab MR labels passed");
  } finally {
    await browser?.close();
    await preview?.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
