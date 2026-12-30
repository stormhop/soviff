const assert = require("node:assert/strict");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { connectSpaces, emptyMergeCard } = require("./lib/task-navigation.cjs");

async function run() {
  const preview = await startTempPreview("soviff-new-review-", process.env, { fixture: "demo" });
  let browser;
  try {
    browser = await (process.env.WEBKIT ? webkit : chromium).launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 820 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const shot = (name) => process.env.SHOTS && page.screenshot({ path: process.env.SHOTS + "/" + name + ".png", animations: "disabled" });
    const save = (patch) => page.request.post(preview.url + "/api/settings/set", { data: { patch } });
    await connectSpaces(preview.url, { GitHub: "hub", GitLab: "lab" });
    await save({ uiLanguage: "ru", themeMode: "dark", onboarding: { done: true } });
    let provider = "GitLab";
    let refuse = "";
    let existing;
    let log = "Start\n" + Array.from({ length: 60 }, (_, index) => "step " + index).join("\n");
    let status = "running";
    const compared = [];
    const created = [];
    const sha = "a".repeat(40);
    const suggestion = Array.from({ length: 14 }, (_, index) => "const line" + index + " = \"" + "wide ".repeat(40) + "\";").join("\n");
    const row = () => ({
      projectId: "atlas", provider, kind: provider === "GitLab" ? "MR" : "PR", repo: "team/app", id: provider === "GitLab" ? "!42" : "#42", number: 42,
      title: "Validate state", author: "anna", participants: {}, assignees: [], reviewers: [], labels: [], branch: "fix/state", targetBranch: "main", state: "opened",
      body: "Text\n\n".repeat(12), url: "https://example.test/team/app/42", updated: new Date().toISOString(), headSha: sha, pipelineId: 9,
    });
    await page.route("**/api/integrations/accounts", (route) => route.fulfill({ json: { accounts: [
      { id: "hub", provider: "GitHub", host: "github.com", login: "bob" },
      { id: "lab", provider: "GitLab", host: "gitlab.example.test", login: "alice" },
    ] } }));
    await page.route("**/api/hosted/source", (route) => route.fulfill({ json: provider }));
    await page.route("**/api/hosted/create-pr", (route) => {
      if (refuse) return route.fulfill({ status: 400, json: { error: refuse } });
      created.push(route.request().postDataJSON());
      return route.fulfill({ json: { url: "https://example.test/43", number: 43, warning: provider === "GitHub" ? "Review cannot be requested from pull request author." : undefined } });
    });
    await page.route("**/api/hosted/inbox**", (route) => {
      const op = route.request().url().split("/api/hosted/inbox")[1];
      const data = route.request().postDataJSON();
      const json = (value) => route.fulfill({ json: value });
      if (op === "") return json([row()]);
      if (op === "/review/form")
        return json({
          defaultBranch: "main", triage: true, squash: "default_on", removeSource: true,
          templates: provider === "GitLab" ? [{ file: "Default", name: "Default", body: "## Why\n" }, { file: "Hotfix", name: "Hotfix", body: "## Risk\n" }] : [],
        });
      if (op === "/review/compare") {
        compared.push(data);
        const none = data.newReview.base === "release/18";
        return json({
          existing, total: none ? 0 : 5, files: none ? 0 : 7,
          commits: none ? [] : ["Polish", "Test", "Rename", "Extract", "Validate missing state"].map((message, index) => ({ sha: String(index).repeat(40), message, author: "Anna", date: "" })),
        });
      }
      if (op === "/options")
        return json(data.id === "milestone" ? [{ id: 501, number: 4, name: "0.2" }] : ["main", "release/18", "feature/remote"].filter((name) => name.includes(data.query)).map((name) => ({ name })));
      if (op === "/labels") return json({ labels: [{ name: "bug", color: "d73a4a" }], hasMore: false });
      if (op === "/users") return json({ host: "example.test", users: [{ username: "anna", name: "Anna Reed" }] });
      if (op === "/card") return json(emptyMergeCard);
      if (op === "/detail")
        return json({
          item: row(), title: row().title, state: "opened", headRefName: "fix/state", approvals: 0, reviewers: [], checks: [],
          comments: [{ id: "one", path: "src/state.ts", line: 10, text: "x", messages: [{ author: "anna", body: "Please change\n\n```suggestion:-0+0\n" + suggestion + "\n```\n\n" + "More text\n\n".repeat(30) }] }],
        });
      if (op === "/pipelines") return json({ pipelines: [{ id: 9, sha, status, ref: "fix/state" }], hasMore: false });
      if (op === "/pipeline/jobs") return json({ pipeline: { id: 9, sha, status, ref: "fix/state" }, jobs: [{ id: 90, name: "unit", stage: "test", status }], hasMore: false });
      if (op === "/pipeline/log") return json({ text: log, truncated: false });
      return json([]);
    });
    const dialog = page.getByRole("dialog", { name: /^New (merge|pull) request/ });
    const button = (name, root = dialog) => root.getByRole("button", { name, exact: true });
    const option = (name) => page.getByRole("option", { name, exact: true });
    const pick = async (field, name, search) => {
      await dialog.getByRole("button", { name: new RegExp("^" + field + ": ") }).click();
      if (search) await page.getByPlaceholder("Search branches").fill(search);
      await option(name).click();
    };
    const openList = async (source) => {
      provider = source;
      await page.goto(preview.url + "/#screen=tasks&source=" + source);
      await page.reload();
      await page.locator(".gl-table-title").first().waitFor();
    };

    await openList("GitLab");
    const title = page.locator(".gl-table-title").first();
    await title.hover();
    assert.equal(await title.evaluate((node) => getComputedStyle(node).textDecorationLine), "none", "titles are not underlined on hover");
    await page.getByRole("button", { name: "New merge request", exact: true }).click();
    await dialog.waitFor();
    await dialog.getByText("5 commits", { exact: true }).waitFor();
    assert.ok(compared.at(-1).workspaceId, "a local branch is compared from the local folder");
    await button("Push and create merge request").waitFor();
    assert.equal(await dialog.getByRole("textbox", { name: "Description" }).inputValue(), "## Why\n");
    await shot("mr-local-dark");
    await pick("Source branch", "feature/remote", "feature");
    await dialog.getByRole("button", { name: "Target branch: main" }).waitFor();
    await dialog.getByText("7 files changed").waitFor();
    await dialog.getByText("and 2 more").waitFor();
    assert.equal(compared.at(-1).workspaceId, undefined);
    assert.equal(await button("Generate with AI").count(), 0, "the draft needs local changes");
    assert.equal(await dialog.getByRole("textbox", { name: /^Title/ }).inputValue(), "Validate missing state");
    await pick("Target branch", "release/18");
    await dialog.getByText("feature/remote has no new commits compared with release/18").waitFor();
    assert.ok(await button("Create merge request").isDisabled());
    await pick("Target branch", "feature/remote");
    await dialog.getByText("Choose two different branches").waitFor();
    await pick("Target branch", "main");
    await dialog.getByRole("combobox", { name: "Template" }).click();
    await option("Hotfix").click();
    assert.equal(await dialog.getByRole("textbox", { name: "Description" }).inputValue(), "## Risk\n");
    await dialog.getByRole("button", { name: "Reviewers: None" }).click();
    await page.getByRole("checkbox", { name: "Anna Reed" }).click();
    await page.keyboard.press("Escape");
    await dialog.getByRole("button", { name: "Milestone: None" }).click();
    await option("0.2").click();
    assert.ok(await dialog.getByRole("checkbox", { name: "Squash commits when merging" }).isChecked());
    await dialog.getByRole("checkbox", { name: "Delete source branch when merged" }).click();
    const editor = dialog.locator(".gl-editor");
    const handles = await editor.evaluate((node) => [getComputedStyle(node).resize, getComputedStyle(node.querySelector("textarea")).resize]);
    assert.deepEqual(handles, ["vertical", "none"], "the resize handle sits in the corner of the whole editor");
    await editor.evaluate((node) => { node.style.height = "320px"; });
    assert.ok(await editor.evaluate((node) => node.querySelector("textarea").clientHeight > 240), "the text area follows the editor");
    await shot("mr-remote-dark");
    refuse = "GitLab (gitlab.example.test): 409 Conflict. Another open merge request already exists for this source branch: !9";
    await button("Create merge request").click();
    await dialog.getByRole("alert").waitFor();
    assert.equal(await dialog.getByRole("textbox", { name: "Description" }).inputValue(), "## Risk\n");
    refuse = "";
    await button("Create merge request").click();
    await dialog.waitFor({ state: "detached" });
    await page.getByText("Merge request !43 created").waitFor();
    assert.deepEqual(created[0].newReview, {
      title: "Validate missing state", body: "## Risk\n", base: "main", head: "feature/remote", draft: false,
      labels: [], assignees: [], reviewers: ["anna"], milestone: 501, squash: true, removeSource: false,
    });
    assert.equal(created[0].account.siteId, "lab");

    await page.locator(".gl-table-title").first().click();
    const code = page.locator(".gl-suggestion-code").first();
    await code.scrollIntoViewIfNeeded();
    const pane = page.locator(".review-scroll:visible");
    const before = await pane.evaluate((node) => node.scrollTop);
    await code.hover();
    await page.mouse.wheel(0, 160);
    await page.waitForFunction((top) => [...document.querySelectorAll(".review-scroll")].some((node) => node.clientHeight && node.scrollTop > top + 40), before);
    await code.hover();
    await page.mouse.wheel(160, 0);
    await page.waitForFunction(() => document.querySelector(".gl-suggestion-code").scrollLeft > 40);
    await page.locator(".review-tabs button").filter({ hasText: "Pipelines" }).click();
    await page.getByRole("button", { name: /^unit #90/ }).click();
    const text = page.locator(".gl-job-log pre");
    await text.getByText("step 59").waitFor();
    await page.getByRole("status").filter({ hasText: "Live" }).waitFor();
    await shot("log-live-dark");
    log += "\nfresh line";
    await text.getByText("fresh line").waitFor({ timeout: 5000 });
    assert.ok(await text.evaluate((node) => node.scrollHeight - node.clientHeight - node.scrollTop < 40), "the log follows new lines");
    status = "success";
    log += "\nJob succeeded";
    await page.getByRole("button", { name: "Refresh pipelines and logs", exact: true }).click();
    await text.getByText("Job succeeded").waitFor();
    await page.locator(".gl-log-live").waitFor({ state: "detached" });

    await save({ themeMode: "light" });
    await openList("GitHub");
    await page.getByRole("button", { name: "New pull request", exact: true }).click();
    await dialog.waitFor();
    await pick("Source branch", "feature/remote");
    await dialog.getByText("5 commits", { exact: true }).waitFor();
    assert.equal(await dialog.getByRole("checkbox", { name: "Squash commits when merging" }).count(), 0);
    await dialog.getByRole("button", { name: "Labels: None" }).click();
    await page.getByRole("checkbox", { name: "bug" }).click();
    await page.keyboard.press("Escape");
    await dialog.getByRole("button", { name: "Milestone: None" }).click();
    await option("0.2").click();
    await dialog.getByRole("checkbox", { name: "Mark as draft" }).click();
    await shot("pr-light");
    await button("Create pull request").click();
    await dialog.waitFor({ state: "detached" });
    await page.getByText(/Some fields were not saved: Review cannot be requested/).waitFor();
    assert.deepEqual(created[1].newReview, {
      title: "Validate missing state", body: "", base: "main", head: "feature/remote", draft: true,
      labels: ["bug"], assignees: [], reviewers: [], milestone: 4,
    });
    existing = { url: "https://example.test/5", number: 5 };
    await page.setViewportSize({ width: 700, height: 720 });
    await page.getByRole("button", { name: "New pull request", exact: true }).click();
    await dialog.getByText("Pull request #5 is already open for these branches").waitFor();
    assert.ok(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth + 1));
    await shot("pr-existing-narrow");
    assert.deepEqual(errors, []);
    console.log("New merge and pull requests, live job log and nested scrolling passed");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
