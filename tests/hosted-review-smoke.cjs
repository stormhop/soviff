const assert = require("node:assert/strict");
const fs = require("node:fs/promises"),
  os = require("node:os"),
  path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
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
    browser = await chromium.launch();
    const page = await browser.newPage({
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
    await post("settings/set", { patch: { provider: "fake" } });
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
    await btn("Checks").click();
    assert.equal(await btn("Open hosted review").innerText(), "#42");
    await btn("Fix").waitFor();
    await shot("checks");
    const action = page.waitForResponse((r) =>
      r.url().endsWith("/git/agent-action"),
    );
    await btn("Fix").click();
    await page.getByRole("dialog").getByRole("button", { name: "Send to chat" }).click();
    const response = await action;
    assert.equal(response.status(), 200, await response.text());
    const thread = await post("thread/get", { id: await response.json() });
    assert(JSON.stringify(thread).includes("TestSearch failed"));
    await page
      .getByLabel("Right sidebar")
      .getByRole("button", { name: "Source Control", exact: true })
      .click();
    await btn("More Git actions").click();
    await page.getByRole("menuitem", { name: "Create PR", exact: true }).click();
    await page.getByRole("dialog").waitFor();
    await page.getByLabel("Base", { exact: true }).fill("stable");
    await page.getByLabel("Title", { exact: true }).fill("Improve task search");
    await page
      .getByLabel("Description", { exact: true })
      .fill("Search issues and pull requests in the workspace.");
    await shot("create-pr");
    const create = page.waitForResponse((r) =>
      r.url().endsWith("/hosted/create-pr"),
    );
    await btn("Push & Create PR").click();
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
    await btn("Tasks").click();
    await page
      .locator(".task-title")
      .filter({ hasText: "Search across task sources" })
      .waitFor();
    const sources = page.getByLabel("Task sources");
    const githubSource = sources.getByRole("radio", { name: "GitHub" });
    await sources.getByRole("radio", { name: "Jira" }).click();
    await page.getByRole("button", { name: "Open Jira Settings" }).waitFor();
    await githubSource.click();
    assert.equal(await githubSource.getAttribute("aria-checked"), "true");
    const repository = page.getByRole("combobox", { name: "Repository", exact: true });
    await repository.click();
    await page.getByRole("option", { name: p.displayName, exact: true }).click();
    assert.equal(await repository.innerText(), p.displayName);
    await repository.click();
    await page.getByRole("option", { name: "All repositories", exact: true }).click();
    await shot("tasks");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await page
      .getByRole("dialog")
      .getByRole("combobox")
      .fill("Search across task sources");
    await page
      .getByRole("option").filter({ hasText: "GitHub #19" })
      .click();
    await page.getByText("Ready for review").waitFor();
    await shot("issue");
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Start workspace" })
      .click();
    await page.getByRole("button", { name: "Clear #19" }).waitFor();
    const result = page.waitForResponse((r) =>
      r.url().endsWith("/workspace/create"),
    );
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /^Create / })
      .click();
    const linked = await result;
    assert.equal(linked.status(), 200, await linked.text());
    assert.equal((await linked.json()).linkedItems[0].number, 19);
    console.log("Stage 14 smoke passed");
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
