const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { connectSpaces } = require("./lib/task-navigation.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-mr-labels-", process.env, { fixture: "jira" });
  const engine = process.env.WEBKIT ? webkit : chromium;
  const browser = await engine.launch();
  const page = await browser.newPage({ viewport: { width: 1360, height: 800 }, locale: "en-US" });
  const q = (s) => page.locator(s);
  const menu = q(".gl-edit-labels");
  const btn = (name, root = page) => root.getByRole("button", { name, exact: true });
  const choice = (name) => menu.getByRole("checkbox", { name, exact: true });
  const open = () => btn("Edit labels").click();
  const section = q(".gl-label-section");
  const save = () => btn("Save labels", menu).click();
  const errors = [],
    reads = [],
    writes = [];
  const shot = async (n) => {
    if (!process.env.SHOTS) return;
    await fs.mkdir(process.env.SHOTS, { recursive: true });
    await page.screenshot({
      path: path.resolve(process.env.SHOTS, engine.name() + "-labels-" + n + ".png"),
      animations: "disabled",
    });
  };
  const host = "gitlab.example.test";
  const catalog = [
    { name: "factory::all", color: "398bc4" },
    { name: "ai_review_complete", color: "008275" },
    { name: "needs QA", color: "8957c4", description: "Waiting for the QA team" },
    { name: "ready for release", color: "137e39" },
    { name: "issue::bug", color: "cf222e" },
  ];
  let applied = ["ai_review_complete", "factory::all"];
  let rejectRead = true,
    rejectWrite = true;
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  try {
    page.setDefaultTimeout(7500);
    page.on("pageerror", (error) => errors.push(error.message));
    await page.request.post(preview.url + "/api/settings/set", {
      data: { patch: { uiLanguage: "en", themeMode: "dark", darkTheme: "github-dimmed" } },
    });
    await connectSpaces(preview.url, { GitLab: "office" });
    await page.route("**/api/integrations/accounts", (r) =>
      r.fulfill({
        json: { accounts: [{ provider: "GitLab", id: "office", login: "sam", host }] },
      }),
    );
    await page.route("**/api/hosted/source", (r) => r.fulfill({ json: "GitLab" }));
    await page.route("**/api/hosted/inbox**", async (route) => {
      const op = route.request().url().split("/api/hosted/inbox")[1];
      const req = route.request().postDataJSON();
      const task = {
        id: "!9",
        number: 9,
        state: "opened",
        provider: "GitLab",
        repo: "group/project",
        projectId: "atlas",
        kind: "MR",
        title: "Edit labels",
        branch: "fix/labels",
        targetBranch: "main",
        author: "sam",
        labels: applied,
        assignees: ["sam"],
        updated: new Date().toISOString(),
        url: "https://" + host + "/group/project/-/merge_requests/9",
      };
      const reply = (json) => route.fulfill({ json });
      if (!op) return reply([task]);
      if (op === "/detail")
        return reply({ item: task, headRefName: task.branch, comments: [], approvals: 0, reviewers: [], checks: [] });
      if (op === "/labels") {
        reads.push(req);
        if (rejectRead) {
          rejectRead = false;
          return route.fulfill({ status: 403, json: { error: "403 Forbidden" } });
        }
        if (req.query)
          return reply({
            labels: catalog.filter((l) => l.name.toLowerCase().includes(req.query.toLowerCase())),
            hasMore: false,
          });
        return reply({
          labels: req.labelPage === 1 ? catalog.slice(0, 3) : catalog.slice(3),
          hasMore: req.labelPage === 1,
        });
      }
      if (op === "/labels/update") {
        writes.push(req);
        if (rejectWrite) {
          rejectWrite = false;
          return route.fulfill({ status: 403, json: { error: "GitLab: 403 Forbidden" } });
        }
        await held;
        applied = applied.filter((name) => !req.labelChanges.remove.includes(name)).concat(req.labelChanges.add);
        return reply({ labels: applied });
      }
      return route.fulfill({ status: 404 });
    });
    await page.goto(preview.url + "/#screen=tasks&source=GitLab");
    await q(".gl-table-title").first().click();
    await section.getByText("factory::all").waitFor();
    assert.equal(reads.length, 0);
    await open();
    await menu.getByRole("alert").waitFor();
    await btn("Retry", menu).click();
    await choice("needs QA").waitFor();
    assert.equal(await choice("factory::all").isChecked(), true);
    assert.ok(await btn("Save labels", menu).isDisabled());
    await choice("factory::all").click();
    await btn("Cancel", menu).click();
    assert.equal(writes.length, 0);
    await section.getByText("factory::all").click();
    await btn("Load more labels", menu).click();
    await choice("issue::bug").waitFor();
    await shot("options");
    await choice("factory::all").click();
    const field = menu.getByRole("textbox", { name: "Search labels" });
    await field.fill("needs");
    await choice("needs QA").waitFor();
    await field.press("ArrowDown");
    assert.ok(await choice("needs QA").evaluate((n) => document.activeElement === n));
    await page.keyboard.press("Space");
    await field.fill("release");
    await choice("ready for release").click();
    await field.fill("");
    assert.ok(await choice("needs QA").isChecked());
    await save();
    await menu.getByRole("alert").filter({ hasText: "denied access" }).waitFor();
    assert.deepEqual(applied, ["ai_review_complete", "factory::all"]);
    assert.equal(writes.length, 1);
    await shot("denied");
    applied.push("changed elsewhere");
    await save();
    await page.waitForFunction(() => document.querySelector('[aria-label="Edit labels"][data-slot=button]')?.disabled);
    assert.ok(await btn("Save labels", menu).isDisabled());
    release();
    await menu.waitFor({ state: "detached" });
    await section.getByText("changed elsewhere", { exact: true }).waitFor();
    await section.getByText("needs QA", { exact: true }).waitFor();
    assert.equal(await section.getByText("factory::all").count(), 0);
    assert.equal(writes.length, 2);
    assert.deepEqual(writes.at(-1).labelChanges, { add: ["needs QA", "ready for release"], remove: ["factory::all"] });
    for (const body of [...reads, ...writes]) {
      assert.equal(body.offset, 9);
      assert.equal(body.account.siteId, "office");
      assert.equal(body.projectId, "atlas");
      assert.equal(body.name, "group/project");
    }
    assert.ok(reads.some((x) => x.query === "release"));
    assert.ok(reads.some((x) => x.labelPage === 2));
    await shot("updated");
    await btn("Back to reviews").click();
    await q(".gl-table").getByText("changed elsewhere").waitFor();
    await q(".gl-table-title").first().click();
    await page.setViewportSize({ width: 840, height: 590 });
    await open();
    await btn("Clear selection", menu).click();
    await shot("narrow");
    await save();
    await section.getByText("None", { exact: true }).waitFor();
    assert.equal(applied.length, 0);
    await open();
    await choice("factory::all").click();
    await save();
    await section.getByText("factory::all").waitFor();
    assert.deepEqual(applied, ["factory::all"]);
    assert.deepEqual(errors, []);
    console.log(
      "MR labels, empty selection, server-side search, pagination, cancellation, stale writes and retry passed",
    );
  } catch (e) {
    await shot("failure");
    throw e;
  } finally {
    release();
    await browser.close();
    await preview.close();
  }
}
smoke().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
