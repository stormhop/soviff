const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { addFilter, chooseSource, connectSpaces } = require("./lib/task-navigation.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-github-", process.env, { fixture: "demo" });
  const shots = process.env.SMOKE_SHOTS;
  let browser;
  try {
    browser = await (process.env.WEBKIT ? webkit : chromium).launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(7000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const shot = async (name) => {
      if (!shots) return;
      await fs.mkdir(shots, { recursive: true });
      await page.screenshot({ path: path.join(shots, "github-" + name + ".png") });
    };
    await page.request.post(preview.url + "/api/settings/set", { data: { patch: { uiLanguage: "en", themeMode: "light", onboarding: { done: true } } } });
    await connectSpaces(preview.url, { GitHub: "me" });
    const sha = "a".repeat(40);
    const now = new Date().toISOString();
    const pull = {
      provider: "GitHub", kind: "PR", repo: "example/atlas", projectId: "atlas", id: "#18", number: 18, title: "APP-7 Search by several tags", state: "open",
      author: "alex", assignees: ["alex"], reviewers: ["sam"], participants: { sam: { name: "Sam Rivera", avatarUrl: "https://avatars.githubusercontent.com/u/1" } },
      labels: ["search"], branch: "pagination", targetBranch: "main", checks: "FAILURE", openThreads: 1, notesCount: 3, updated: now,
      url: "https://github.com/example/atlas/pull/18", body: "Keeps the **order** of results.",
    };
    const run = { id: 9, name: "CI", sha, ref: "pagination", status: "failed", webUrl: "https://github.com/example/atlas/actions/runs/9", createdAt: now, username: "alex", canRetry: true };
    const requests = [];
    let approved = false;
    await page.route("https://avatars.githubusercontent.com/**", (r) => r.fulfill({ status: 404 }));
    await page.route("**/api/integrations/accounts", (r) => r.fulfill({ json: { accounts: [{ id: "me", login: "alex", host: "github.com", provider: "GitHub" }] } }));
    await page.route("**/api/hosted/source", (r) => r.fulfill({ json: r.request().postDataJSON().projectId === "atlas" ? "GitHub" : "" }));
    await page.route("**/api/hosted/inbox**", (r) => {
      const op = r.request().url().split("/api/hosted/")[1], body = r.request().postDataJSON();
      requests.push({ op, ...body });
      if (op === "inbox/approval") approved = body.action === "approve";
      const json = {
        inbox: body.mergeRequestFilter?.state === "merged" ? [] : [pull],
        "inbox/detail": {
          item: pull, headRefName: "pagination", reviewers: ["sam"], approvals: Number(approved), approvedBy: approved ? ["alex"] : [], approval: { sha, allowed: true, approved, reauthenticate: false },
          checks: [{ id: "1", name: "deploy preview", status: "success", url: "https://ci.example.test/1" }],
          comments: [
            { id: "thread", path: "index.ts", line: 1, context: "@@ -1 +1 @@", text: "", messages: [{ author: "sam", body: "What about an empty tag?", createdAt: now }] },
            { id: "note", path: "", individual: true, text: "", messages: [{ author: "sam", body: "Looks good", createdAt: now }] },
          ],
        },
        "inbox/pipelines": { pipelines: [run], hasMore: false, headSha: sha, sourceBranch: "pagination", fork: false, canRun: false },
        "inbox/pipeline/jobs": { jobs: [{ id: 1, stage: "CI", name: "lint", status: "success" }, { id: 2, stage: "CI", name: "unit", status: "failed", steps: [{ name: "Checkout", status: "success", duration: 2 }, { name: "Run tests", status: "failed", duration: 22 }] }], hasMore: false, pipeline: run },
        "inbox/pipeline/log": { text: "FAIL search.test.ts", truncated: false },
        "inbox/pipeline/retry": { ...run, status: "pending", canRetry: false },
        "inbox/labels": { labels: [{ name: "search", color: "277ad4" }, { name: "ui", color: "e27710" }], hasMore: false },
        "inbox/labels/update": { labels: ["search", "ui"] },
        "inbox/issues": [{ ...pull, kind: "Issue", id: "#7", number: 7, title: "Remember the last search", url: "https://github.com/example/atlas/issues/7", checks: "" }],
        "inbox/options": [{ name: "main" }],
        "inbox/users": { host: "github.com", users: [{ username: "kim" }] },
      }[op];
      return r.fulfill({ json: json ?? true });
    });
    const last = (op) => requests.filter((request) => request.op === op).at(-1);
    const wait = async (check, label) => {
      for (let i = 0; i < 60; i++) {
        if (check()) return;
        await page.waitForTimeout(100);
      }
      assert.fail(label + " " + JSON.stringify(requests.at(-1)));
    };
    const button = (name, root = page) => root.getByRole("button", { name, exact: true });
    const tab = (name) => page.locator(".review-tabs [data-slot=toggle-group-item]").filter({ hasText: name }).click();

    await page.goto(preview.url);
    await chooseSource(page, "github");
    const row = page.locator(".gl-table-title");
    await row.waitFor();
    await page.getByRole("heading", { name: "Pull requests", exact: true }).waitFor();
    assert.equal(last("inbox").account.siteId, "me");
    assert.equal(last("inbox").spaceId, "default");
    assert.deepEqual(last("inbox").projectIds, ["atlas"]);
    assert.equal(await page.getByText(/merge request|\bMR\b/i).count(), 0, "GitHub must not mention merge requests");
    await shot("queue");
    const repository = page.getByRole("button", { name: "Repository: Projects of the space" });
    await repository.locator("svg").first().waitFor();
    await repository.click();
    await page.getByRole("option", { name: "Atlas" }).locator("img, span span").first().waitFor();
    await shot("repositories");
    await page.getByPlaceholder("Search repositories").fill("atl");
    assert.deepEqual(await page.getByRole("option").allInnerTexts().then((rows) => rows.map((row) => row.split("\n").at(-1))), ["Atlas"]);
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Repository: Atlas" }).waitFor();
    await wait(() => last("inbox").projectId === "atlas", "repository");
    await page.getByRole("button", { name: "Repository: Atlas" }).click();
    await page.getByRole("option", { name: "Projects of the space" }).click();
    await repository.waitFor();

    await addFilter(page, "Target branch", "main");
    await wait(() => last("inbox").mergeRequestFilter.targetBranch === "main", "filter");
    await page.getByRole("combobox", { name: "Sort by" }).click();
    assert.equal(await page.getByRole("option", { name: "Title A–Z" }).count(), 0);
    await page.keyboard.press("Escape");
    await page.locator(".gl-state-tabs [data-slot=toggle-group-item]").filter({ hasText: "Merged" }).click();
    await wait(() => last("inbox").mergeRequestFilter.state === "merged", "merged");
    await page.locator(".gl-state-tabs [data-slot=toggle-group-item]").filter({ hasText: /^Open$/ }).click();

    await row.click();
    await page.locator(".review-thread").nth(1).waitFor();
    assert.equal(await button("Reply").count(), 1, "GitHub has no replies to plain comments");
    await button("Chat").waitFor();
    assert.equal(await button("Open workspace").count(), 0);
    await shot("overview");
    await button("Approve").click();
    await page.getByRole("dialog").getByRole("button", { name: "Approve", exact: true }).click();
    await button("Revoke approval").waitFor();
    assert.equal(last("inbox/approval").expectedSha, sha);
    await page.getByRole("textbox", { name: "Comment" }).fill("Thanks");
    await button("Comment").click();
    await wait(() => last("inbox/thread")?.action === "comment", "comment");
    assert.equal(await button("Start a thread").count(), 0);
    await button("Edit", page.locator(".gl-people-panel")).or(page.locator(".gl-people-panel").getByRole("button", { name: /labels/i })).first().click();
    await page.getByRole("checkbox", { name: /ui/ }).click();
    await page.getByRole("button", { name: /^(Save|Apply)/ }).last().click();
    await wait(() => last("inbox/labels/update")?.labelChanges.add.join() === "ui", "labels");

    const tabs = await page.locator(".review-tabs [data-slot=toggle-group-item]").allTextContents();
    assert.equal(tabs.length, 4);
    for (const [i, title] of ["Conversation", "Commits", "Checks", "Files changed"].entries())
      assert.ok(tabs[i].includes(title));
    await tab("Checks");
    await page.locator(".gl-job-log").getByText("FAIL search.test.ts").waitFor();
    await page.locator('.workflow-steps [data-status="failed"]').getByText("Run tests").waitFor();
    await page.getByRole("region", { name: "Other checks" }).getByRole("button", { name: /deploy preview/ }).waitFor();
    assert.equal(await button("Run pipeline").count(), 0);
    const auto = page.getByRole("switch", { name: "Auto-refresh" });
    assert.equal(await auto.getAttribute("aria-checked"), "false", "GitHub is not polled by default");
    await page.getByText("uses the API limit").waitFor();
    await shot("checks");
    await auto.click();
    assert.equal(await auto.getAttribute("aria-checked"), "true");
    await tab("Conversation");
    await tab("Checks");
    assert.equal(await auto.getAttribute("aria-checked"), "true", "the choice is remembered");
    await auto.click();
    await button("Retry run").click();
    await page.getByRole("dialog").getByRole("button", { name: "Retry run" }).click();
    await wait(() => last("inbox/pipeline/retry")?.pipelineId === 9, "retry");

    await button("Back to reviews").click();
    await page.locator("[data-rail-page-header]").getByText("Issues", { exact: true }).click();
    await page.waitForURL(/source=GitHub&view=issues/);
    await page.getByText("Remember the last search").waitFor();
    await shot("issues");
    await page.setViewportSize({ width: 860, height: 700 });
    assert.ok(await page.locator("[data-rail-page-header]").evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    for (const label of await page.locator("[data-rail-page-header] [data-slot=toggle-group-item]").all())
      assert.notEqual(await label.evaluate((el) => getComputedStyle(el).fontSize), "0px", "the section switch keeps its labels in a narrow window");
    assert.ok(requests.every((request) => request.spaceId === "default" && request.account.siteId === "me"), "every request names the space and its account");
    assert.deepEqual(errors, []);
    console.log("GitHub queue, filters, review, approval, labels, checks and issues passed");
  } catch (error) {
    if (shots) await browser?.contexts()[0]?.pages()[0]?.screenshot({ path: path.join(shots, "github-failure.png") }).catch(() => {});
    throw error;
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
