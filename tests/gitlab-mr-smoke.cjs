const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { addFilter, pickFilter } = require("./lib/task-navigation.cjs");

async function run() {
  const preview = await startTempPreview("soviff-mr-", process.env, { fixture: "jira" });
  const errors = [];
  let browser, page;
  const shots = process.env.SHOTS;
  const screenshot = async (label) => {
    if (!shots || !page) return;
    await fs.mkdir(shots, { recursive: true });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: path.join(shots, label + ".png"), animations: "disabled" });
  };
  try {
    browser = await (process.env.WEBKIT ? webkit : chromium).launch();
    page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: "en-US", reducedMotion: "reduce" });
    page.setDefaultTimeout(7500);
    page.on("pageerror", (e) => errors.push(e.message));
    const post = async (method, data = {}) => {
      const response = await page.request.post(preview.url + "/api/" + method, { data });
      assert.ok(response.ok(), await response.text());
      return response.json();
    };
    const q = (selector) => page.locator(selector);
    const button = (name, root = page) => root.getByRole("button", { name, exact: true });
    const choose = async (name, value, root = page) => {
      await root.getByRole("combobox", { name, exact: true }).click();
      await page.getByRole("option", { name: value, exact: typeof value === "string" }).click();
    };
    const dialog = q('[role="dialog"]:visible').last();
    const card = (key) => q('[data-issue="' + key + '"]');
    const view = (name) => q(".review-tabs button").filter({ hasText: name }).click();
    const tab = (name) => q(".gl-state-tabs [data-slot=toggle-group-item]").filter({ hasText: name }).click();
    const scope = (name) => q(".ws-nav").getByRole("button", { name, exact: true }).click();
    const space = async (name) => {
      await q(".ws-space-switcher").click();
      await page.getByRole("menuitemradio", { name: new RegExp("^" + name + "( |$)") }).click();
    };
    const requests = [],
      writes = [],
      traceReads = [],
      messages = [],
      approvals = [];
    let approved = false;
    let calledSend = 0,
      rejectComment = true,
      rejectCreate = true,
      hold;
    const host = "gitlab.example.test";
    const accounts = ["primary", "office"].map((id) => ({ id, provider: "GitLab", host, login: id }));
    await post("settings/set", {
      patch: {
        uiLanguage: "en",
        onboarding: { done: true },
        spaces: [
          { id: "team", name: "Team", accounts: { Jira: "server:demo", GitLab: "office" } },
          { id: "other", name: "Other", accounts: { Jira: "server:demo", GitLab: "primary" } },
        ],
      },
    });
    for (const id of ["atlas", "beacon", "harbor"])
      await post("project/update", { id, patch: { spaceId: id === "atlas" ? "team" : "other" } });
    await page.addInitScript(() =>
      localStorage.setItem("sidebar.space", JSON.stringify({ selected: "team", lastWorkspace: {} })),
    );
    const mock = (api, fn) => page.route("**/api/" + api, (route) => fn(route, route.request().postDataJSON()));
    await mock("integrations/accounts", (route) =>
      route.fulfill({ json: { accounts } }),
    );
    await mock("hosted/source", (route) => route.fulfill({ json: "GitLab" }));
    await mock("thread/send", (route) => {
      calledSend++;
      return route.continue();
    });
    const drafts = [];
    await mock("hosted/create-pr", (route, body) => {
      drafts.push(body);
      return route.fulfill({ json: "" });
    });
    const uri = "https://" + host + "/team/atlas";
    const row = {
      projectId: "atlas",
      provider: "GitLab",
      kind: "MR",
      repo: "team/atlas",
      id: "!42",
      number: 42,
      title: "Handle missing state",
      author: "alex",
      participants: { alex: { name: "Alex Rowan" }, sam: { name: "Sam Lee" } },
      assignees: ["alex"],
      reviewers: ["sam"],
      branch: "pagination",
      targetBranch: "main",
      state: "opened",
      labels: ["api", "tests"],
      body: "Associated with APP-4120",
      url: uri + "/-/merge_requests/42",
      checks: "FAILED",
      openThreads: 1,
      notesCount: 3,
      updated: new Date().toISOString(),
      pipelineId: 71,
    };
    await mock("hosted/tasks", (route, body) =>
      route.fulfill({
        json: body.projectId === "atlas" ? [{ ...row, title: "Jump to this merge request" }] : [],
      }),
    );
    const note = (id, author, text, more = {}) => ({
      id,
      path: "",
      context: "",
      text,
      messages: [{ author, body: text }],
      ...more,
    });
    const comments = [
      note("one", "sam", "Please test the missing value.\n\n```suggestion:-0+0\nreturn state ?? null;\n```", { path: "src/state.ts", context: "Line 10", line: 10 }),
      note("done", "sam", "<!-- bot:finding:1 --> **[low] Resolved before** in `a.ts`\n\n<details><summary>Description</summary>\n\nThe branch is never reached.\n\n</details>", { resolved: true, resolvedBy: "Alex Rowan", resolvedAt: new Date(Date.now() - 3_900_000).toISOString() }),
      note("plain", "alex", "Regular note", { individual: true }),
    ];
    comments[0].messages[0].suggestions = [{ id: 91, line: 10, from: "return state;\n", to: "return state ?? null;\n", applied: false, canApply: true }];
    Object.assign(comments[1].messages[0], { id: "501", url: uri + "/-/merge_requests/42#note_501", name: "Sam Lee", role: "Developer", awards: [], createdAt: new Date(Date.now() - 7_500_000).toISOString() });
    comments[1].messages.push({ id: "502", author: "alex", name: "Alex Rowan", body: "Fixed in the last commit.", awards: [], createdAt: new Date(Date.now() - 3_900_000).toISOString() });
    const reactions = [];
    const pipelines = [
      { id: 71, ref: "pagination", sha: "a".repeat(40), status: "failed", canRetry: true },
      { id: 70, ref: "pagination", sha: "b".repeat(40), status: "success", canRetry: false },
    ].map((run) => ({ ...run, webUrl: uri + "/-/pipelines/" + run.id, createdAt: new Date().toISOString() }));
    let failLog = false,
      delayHistory = false;
    await mock("hosted/inbox**", async (route, body) => {
      const op = route.request().url().split("/api/hosted/inbox")[1];
      requests.push({ op, ...body });
      const json = (value) => route.fulfill({ json: value });
      const fail = (status, error) => route.fulfill({ status, json: { error } });
      if (op === "/users") return json({ host, users: [{ username: "alex", name: "Alex Rowan" }] });
      if (!op) {
        if (body.account.siteId !== "office")
          return json([
            {
              ...row,
              repo: "team/other",
              projectId: "beacon",
              title: "Isolated MR",
              url: "https://" + host + "/team/other/-/merge_requests/42",
            },
          ]);
        if (body.query === "none") return json([]);
        return json([
          row,
          {
            ...row,
            number: 43,
            id: "!43",
            checks: "success",
            pipelineId: 60,
            title: "Update dashboard",
            branch: "retry-checks",
            openThreads: 0,
            url: uri + "/-/merge_requests/43",
          },
        ]);
      }
      if (op === "/review/form") return json({ defaultBranch: "main", templates: [], triage: true, squash: "default_off" });
      if (op === "/review/compare") return json({ commits: [{ sha: "c".repeat(40), message: "Validate state" }], total: 1, files: 2 });
      if (op === "/options") return json([{ name: "main" }, { name: "stable" }, { name: "api" }, { name: "tests" }]);
      if (op === "/detail")
        return json({
          item: row,
          headRefName: "pagination",
          comments,
          approvals: approved ? 2 : 1,
          approvedBy: approved ? ["sam", "alex"] : ["sam"],
          reviewers: ["sam"],
          checks: [],
          approval: { allowed: true, approved, sha: "a".repeat(40), reauthenticate: false },
        });
      if (op === "/reaction") {
        reactions.push(body);
        comments[1].messages[0].awards = [{ name: body.id, count: 1, mine: true, users: ["Alex Rowan"] }];
        return json(comments[1].messages[0].awards);
      }
      if (op === "/approval") {
        approvals.push(body);
        approved = body.action === "approve";
        return json(true);
      }
      if (op === "/thread") {
        messages.push(body);
        if (rejectComment && body.action === "reply") {
          rejectComment = false;
          return fail(403, "GitLab (gitlab.example.test): 403 Forbidden");
        }
        if (body.action === "apply") {
          comments[0].messages[0].suggestions[0].applied = body.id === "91";
          return json(true);
        }
        const thread = comments.find((v) => v.id === body.id);
        if (body.action === "reply") thread.messages.push({ author: "alex", body: body.text });
        else if (body.action === "resolve" || body.action === "reopen") thread.resolved = body.action === "resolve";
        else comments.push(note("n" + comments.length, "alex", body.text, { individual: body.action === "comment" }));
        return json(true);
      }
      if (op === "/pipelines") {
        const firstPage = body.pipelinePage === 1;
        const visible = pipelines.filter((p) =>
          firstPage ? p.id !== 70 && !(delayHistory && p.id === 75) : p.id === 70,
        );
        if (firstPage) delayHistory = false;
        return json({
          headSha: "a".repeat(40),
          sourceBranch: "pagination",
          canRun: true,
          pipelines: firstPage ? visible : visible.map((p) => ({ ...p, status: "running" })),
          hasMore: firstPage,
        });
      }
      const pipeline = pipelines.find((x) => x.id === body.pipelineId);
      if (op === "/pipeline/jobs") {
        const jobs = [
          { stage: "test", name: "unit", status: pipeline.status, id: pipeline.id * 10 + 2, allowFailure: false },
          { stage: "build", name: "compile", status: "success", id: pipeline.id * 10 + 1, allowFailure: false },
        ];
        if (pipeline.id === 70)
          jobs.push({ stage: "test", name: "unit", status: "failed", id: 698, allowFailure: false });
        return json({ pipeline, jobs, hasMore: false });
      }
      if (op === "/pipeline/log") {
        traceReads.push(body);
        if (failLog) return fail(403, "GitLab: 403 Forbidden");
        return json({ text: "\x1b[31mTest failure\x1b[0m\n<mark>trace " + body.jobId + "</mark>\n", truncated: true });
      }
      if (op === "/pipeline/create" || op === "/pipeline/retry") {
        writes.push({ op, ...body });
        if (op.endsWith("/create") && rejectCreate) {
          rejectCreate = false;
          return fail(403, "GitLab: 403 Forbidden");
        }
        if (hold) await hold;
        const started = {
          ...pipelines[0],
          id: op.endsWith("/retry") ? pipeline.id : 75,
          status: "running",
          canRetry: false,
        };
        if (op.endsWith("/retry")) Object.assign(pipeline, started);
        else {
          pipelines.unshift(started);
          delayHistory = true;
        }
        row.checks = started.status;
        row.pipelineId = started.id;
        return json(started);
      }
      return fail(400, "Unexpected route");
    });
    await page.goto(preview.url);
    await q(".ws-project-title").filter({ hasText: "Atlas" }).first().waitFor();
    await scope("GitLab");
    await page.waitForURL(/screen=tasks&source=GitLab/);
    await q(".gl-table-title").first().waitFor();
    const lastQueue = () => requests.filter((v) => !v.op).at(-1);
    assert.deepEqual(lastQueue().projectIds, ["atlas"]);
    assert.equal(lastQueue().account.siteId, "office");
    assert.equal(lastQueue().mergeRequestFilter.state, "opened");
    assert.equal(await q(".gl-toolbar").getByText("Issues", { exact: true }).count(), 0);
    assert.equal(await q(".ws-nav [aria-current=page]").getAttribute("aria-label"), "GitLab");
    await screenshot("merge-requests");
    await button("New merge request").click();
    await dialog.getByRole("heading", { name: "New merge request" }).waitFor();
    assert.equal(await dialog.getByText(/Harbor|Beacon/).count(), 0);
    await dialog.getByRole("button", { name: /^Source branch: / }).click();
    await page.getByRole("option", { name: "pagination", exact: true }).click();
    await dialog.getByRole("button", { name: /^Target branch: / }).click();
    await page.getByRole("option", { name: "stable", exact: true }).click();
    await dialog.getByText("1 commit", { exact: true }).waitFor();
    await dialog.getByRole("textbox", { name: /^Title/ }).fill("APP-4120 · Validate state");
    await screenshot("create-mr");
    assert.equal(drafts.length, 0);
    await button("Cancel", dialog).click();
    assert.equal(drafts.length, 0);
    const merged = page.waitForResponse(
      (response) =>
        response.url().endsWith("/hosted/inbox") &&
        response.request().postDataJSON().mergeRequestFilter.state === "merged",
    );
    await tab("Merged");
    await merged;
    assert.equal(lastQueue().mergeRequestFilter.state, "merged");
    await tab("Open");
    await choose("Review queue", "Review requested");
    await addFilter(page, "Author", "alex");
    await addFilter(page, "Target branch", "main");
    await addFilter(page, "Label", "api");
    await addFilter(page, "Label", "tests");
    await pickFilter(page, /^Pipeline/);
    await page.getByRole("option", { name: "Failed or canceled" }).click();
    await q(".gl-table-title").first().waitFor();
    await page.waitForFunction(() => document.querySelectorAll(".gl-table-title").length === 1);
    assert.equal(lastQueue().action, "review");
    assert.equal(lastQueue().mergeRequestFilter.author, "alex");
    assert.equal(lastQueue().mergeRequestFilter.targetBranch, "main");
    assert.equal(lastQueue().mergeRequestFilter.labels, "api,tests");
    assert.equal(lastQueue().mergeRequestFilter.ci, undefined);
    await screenshot("merge-filtered");
    await button("Saved searches").click();
    await page.getByLabel("Search name").fill("Failed API reviews");
    await button("Save search").click();
    await button("Failed API reviews").waitFor();
    await page.keyboard.press("Escape");
    await button("Clear search and filters").click();
    await q(".gl-table-title").nth(1).waitFor();
    await choose("Sort by", "Title A–Z");
    await page.keyboard.press("ControlOrMeta+f");
    const search = page.getByRole("combobox", { name: "Search MR" });
    await search.fill("none");
    await q('[data-task-empty="search"]').waitFor();
    assert.equal(lastQueue().mergeRequestFilter.orderBy, "title");
    await button("Reset filters").click();
    await button("Saved searches").click();
    await button("Failed API reviews").click();
    await q(".gl-token").nth(4).waitFor();
    await page.waitForFunction(() => document.querySelectorAll(".gl-table-title").length === 1);
    await q(".gl-table-title").first().click();
    await q(".gl-overview").waitFor();
    await q(".review-thread").nth(2).waitFor();
    await screenshot("merge-overview");
    await button("APP-4120", q(".gl-byline")).click();
    await q(".linked-jira .jira-panel h2").waitFor();
    await button("Close Jira issue preview", q(".linked-jira")).click();
    await q(".linked-jira").waitFor({ state: "detached" });
    await button("Approve").click();
    await button("Cancel", dialog).click();
    assert.equal(approvals.length, 0);
    await button("Approve").click();
    await button("Approve", dialog).click();
    await button("Revoke approval").click();
    await button("Revoke approval", dialog).click();
    await button("Approve").waitFor();
    assert.deepEqual(
      approvals.map((a) => a.action),
      ["approve", "unapprove"],
    );
    for (const request of approvals) {
      assert.equal(request.expectedSha, "a".repeat(40));
      assert.equal(request.account.siteId, "office");
      assert.equal(request.spaceId, "team");
      assert.equal(request.projectId, "atlas");
    }
    const suggestion = q(".gl-suggestion");
    assert.deepEqual(await suggestion.locator("[data-sign]").evaluateAll((nodes) => nodes.map((node) => node.dataset.sign + node.querySelector("code").textContent)), ["-return state;", "+return state ?? null;"]);
    await button("Apply", suggestion).click();
    await suggestion.getByText("Applied").waitFor();
    assert.deepEqual([messages.at(-1).action, messages.at(-1).id], ["apply", "91"]);
    await choose("Filter activity", "Comments only");
    assert.equal(await q(".review-thread:visible").count(), 1);
    await choose("Filter activity", "Resolved threads");
    await q(".review-thread:visible").getByText("[low] Resolved before in a.ts").waitFor();
    const done = q('[data-thread="done"]');
    assert.doesNotMatch(await done.innerText(), /<!--|\*\*/);
    assert.match(await done.innerText(), /Sam Lee\s*@sam\s*2 hours ago/);
    await done.getByText("Resolved 1 hour ago by Alex Rowan").waitFor();
    await done.getByText("Developer", { exact: true }).waitFor();
    await done.locator("strong").filter({ hasText: "[low] Resolved before" }).waitFor();
    assert.equal(await done.getByText("The branch is never reached.").isVisible(), false);
    await done.getByText("Description", { exact: true }).click();
    assert.ok(await done.getByText("The branch is never reached.").isVisible(), "details expand inside a resolved thread");
    assert.equal(await done.getByText("Fixed in the last commit.").count(), 0, "replies stay folded");
    await button("Add reaction", done).click();
    await page.locator('.gl-reaction-menu [data-reaction="rocket"]').click();
    await done.locator('.gl-reaction[data-reaction="rocket"][aria-pressed="true"]').waitFor();
    assert.deepEqual([reactions[0].entityId, reactions[0].action, reactions[0].id], ["501", "add", "rocket"]);
    await button("Comment actions", done).click();
    await page.getByRole("menuitem", { name: "Ask agent" }).waitFor();
    await page.getByRole("menuitem", { name: "Copy link" }).waitFor();
    await page.keyboard.press("Escape");
    await done.scrollIntoViewIfNeeded();
    await screenshot("thread-resolved");
    await done.getByRole("button", { name: /1 reply.*Last reply by Alex Rowan 1 hour ago/ }).click();
    await done.getByText("Fixed in the last commit.").waitFor();
    await screenshot("thread-replies");
    await page.setViewportSize({ width: 760, height: 900 });
    await done.scrollIntoViewIfNeeded();
    assert.ok(await done.evaluate((node) => node.scrollWidth <= node.clientWidth + 1), "a thread fits a narrow window");
    await screenshot("thread-narrow");
    await page.setViewportSize({ width: 1440, height: 900 });
    await button("Reopen thread", done).first().click();
    await page.waitForFunction(() => !document.querySelector('[data-thread="done"][data-resolved]'));
    assert.equal(messages.at(-1).action, "reopen");
    await choose("Filter activity", "All discussions");
    const line = q('[data-thread="one"]');
    await button("Reply", line).click();
    const draft = line.getByRole("textbox");
    await draft.fill("**Reviewed** now");
    await button("Preview", line).click();
    await line.locator(".gl-preview strong").waitFor();
    await button("Send", line).click();
    await line.getByRole("alert").waitFor();
    assert.equal(messages.length, 3);
    await button("Write", line).click();
    assert.equal(await draft.inputValue(), "**Reviewed** now");
    await button("Send", line).click();
    await line.locator(".review-message").nth(1).waitFor();
    assert.equal(messages.at(-1).action, "reply");
    await button("Resolve thread", line).first().click();
    await line.getByRole("button", { name: /1 reply/ }).waitFor();
    assert.equal(messages.at(-1).action, "resolve");
    assert.equal(await line.locator(".review-message").count(), 1);
    assert.equal(await q(".review-tabs [data-slot=toggle-group-item]").count(), 4);
    assert.ok(await q(".review-tabs").getByText("Changes", { exact: true }).isVisible());
    const editor = q(".gl-new-comment");
    await editor.getByRole("textbox").fill("A stand-alone comment.");
    await button("Comment", editor).click();
    await q(".review-message").getByText("A stand-alone comment.").waitFor();
    assert.equal(messages.at(-1).action, "comment");
    await editor.getByRole("textbox").fill("A new discussion.");
    await button("Start a thread", editor).click();
    await q(".review-message").getByText("A new discussion.").waitFor();
    assert.equal(messages.at(-1).action, "discuss");
    await view("Pipelines");
    await q(".gl-job-log pre").waitFor();
    assert.equal(writes.length, 0);
    assert.equal(traceReads.at(-1).jobId, 712);
    assert.equal(traceReads.at(-1).spaceId, "team");
    assert.equal(traceReads.at(-1).account.siteId, "office");
    assert.equal(traceReads.at(-1).expectedSha, "a".repeat(40));
    assert.equal(await q(".gl-job-log pre mark").count(), 0);
    assert.match(await q(".gl-job-log pre").innerText(), /<mark>trace 712/);
    assert.doesNotMatch(await q(".gl-job-log pre").innerText(), /\x1b/);
    assert.equal(await q(".gl-stages section").count(), 2);
    await screenshot("pipeline");
    await page.keyboard.press("ControlOrMeta+f");
    const find = page.getByLabel("Find in log");
    assert.ok(await find.evaluate((input) => document.activeElement === input));
    await find.fill("<mark>");
    await q(".gl-job-log pre mark").waitFor();
    assert.equal(await q(".gl-job-log pre mark").innerText(), "<mark>");
    await find.press("Escape");
    await button("Wrap long lines").click();
    assert.equal(await q(".gl-job-log pre").getAttribute("data-wrap"), "false");
    assert.equal(requests.filter((r) => r.op === "/pipelines" && r.pipelinePage === 2).length, 0);
    await button("Older pipelines").click();
    await button("Older pipelines").waitFor({ state: "hidden" });
    await choose("Pipeline", /#70 /);
    await q('[data-job-id="702"]').waitFor();
    await q(".gl-pipeline-bar [data-tone=success]").first().waitFor();
    assert.equal(await q(".gl-job-log pre").count(), 0);
    assert.ok(await button("Retry pipeline").isDisabled());
    assert.equal(await q('[data-job-id="698"]').count(), 0);
    await button("Show earlier attempts (1)").click();
    await q('[data-job-id="698"]').getByText("Earlier attempt").waitFor();
    await q('[data-job-id="698"]').click();
    await q(".gl-job-log pre")
      .getByText(/trace 698/)
      .waitFor();
    await q('[aria-label="Stages"]').click();
    assert.equal(await q(".gl-job-log").count(), 0);
    failLog = true;
    await q('[data-job-id="702"]').click();
    await q(".gl-job-log [role=alert]").waitFor();
    assert.equal(await q(".gl-job-log pre").count(), 0);
    failLog = false;
    await button("Retry", q(".gl-job-log")).click();
    await q(".gl-job-log pre")
      .getByText(/trace 702/)
      .waitFor();
    await choose("Pipeline", /#71 /);
    await q(".gl-job-log pre")
      .getByText(/trace 712/)
      .waitFor();
    await button("Retry pipeline").click();
    await button("Cancel", dialog).click();
    assert.equal(writes.length, 0);
    await button("Run pipeline").click();
    await button("Run pipeline", dialog).click();
    await q(".gl-pipelines [role=alert]").first().waitFor();
    assert.equal(writes.length, 1);
    assert.equal(writes[0].op, "/pipeline/create");
    assert.ok(!writes[0].pipelineId);
    await button("Retry pipeline").click();
    let release;
    hold = new Promise((resolve) => {
      release = resolve;
    });
    await button("Retry pipeline", dialog).click();
    await page.waitForFunction(
      () => document.querySelector(".gl-pipeline-bar [aria-label='Retry pipeline']")?.disabled,
    );
    assert.ok(await button("Run pipeline").isDisabled());
    release();
    hold = undefined;
    await q(".gl-pipeline-bar [data-tone=running]").first().waitFor();
    assert.equal(writes.length, 2);
    assert.equal(writes[1].pipelineId, 71);
    assert.equal(writes[1].expectedSha, "a".repeat(40));
    assert.equal(writes[1].op, "/pipeline/retry");
    assert.equal(writes[1].offset, 42);
    assert.equal(writes[1].projectId, "atlas");
    await button("Run pipeline").click();
    await button("Run pipeline", dialog).click();
    await q(".gl-pipeline-bar [role=combobox]").getByText(/#75 /).waitFor();
    assert.equal(writes.length, 3);
    await page.getByText("Waiting for pipeline history to update…").waitFor();
    assert.ok(await button("Run pipeline").isDisabled());
    assert.equal(await q('[data-job-id="712"]').count(), 0);
    await q('[data-job-id="752"]').click();
    assert.equal(writes.length, 3);
    await button("Analyze with agent").click();
    await dialog.getByLabel("Agent context").waitFor();
    assert.match(await dialog.getByLabel("Agent context").inputValue(), /trace 752/);
    assert.equal(await dialog.getByText("Harbor").count(), 0);
    await button("Open beside", dialog).click();
    const pane = q(".task-agent-panel");
    await pane.locator("[data-native-chat-root]").waitFor();
    const sheet = await q(".col-main").boundingBox();
    const chatSheet = await pane.boundingBox();
    assert.equal(chatSheet.x - sheet.x - sheet.width, 8);
    assert.equal(chatSheet.x + chatSheet.width, page.viewportSize().width - 8);
    assert.equal(chatSheet.y, sheet.y);
    assert.equal(chatSheet.height, sheet.height);
    assert.equal(await pane.evaluate(el => getComputedStyle(el).borderRadius), "12px");
    const handle = await q(".col-dock .resizer").boundingBox();
    assert.equal(handle.x, sheet.x + sheet.width);
    assert.equal(handle.width, 8);
    const id = await pane.locator("[data-chat-thread]").getAttribute("data-chat-thread");
    assert.ok(id);
    assert.equal(calledSend, 0);
    assert.equal((await post("thread/get", { id })).thread.workspaceId, "pagination");
    await screenshot("pipeline-chat");
    await button("Chat", q(".review-bar")).click();
    await choose("Target chat", /!42.*Handle missing state/, dialog);
    assert.ok(await dialog.getByRole("combobox", { name: "Agent" }).isDisabled());
    await dialog.getByLabel("What to do").fill("Keep my existing draft.");
    await button("Open beside", dialog).click();
    await pane
      .getByRole("button", { name: /Remove attachment/ })
      .nth(1)
      .waitFor();
    assert.equal(await pane.locator("[data-chat-thread]").getAttribute("data-chat-thread"), id);
    const prompt = await pane.locator("[data-native-chat-prompt-editor]").innerText();
    assert.match(prompt, /Analyze the job log/);
    assert.match(prompt, /Keep my existing draft/);
    assert.equal(calledSend, 0);
    await scope("Jira");
    await page.getByText("Atlas Kanban", { exact: true }).first().click();
    await card("APP-4120").waitFor();
    assert.equal(await pane.locator("[data-chat-thread]").getAttribute("data-chat-thread"), id);
    await space("Other");
    await pane.waitFor({ state: "detached" });
    await scope("GitLab");
    await page.getByText("Isolated MR", { exact: true }).waitFor();
    assert.equal(lastQueue().account.siteId, "primary");
    assert.deepEqual([...lastQueue().projectIds].sort(), ["beacon", "harbor"]);
    assert.equal(await q(".gl-job-log").count(), 0);
    await button("Saved searches").click();
    await button("Save search").waitFor();
    assert.equal(await button("Failed API reviews").count(), 0);
    await page.keyboard.press("Escape");
    await space("Team");
    await pane.locator("[data-native-chat-root]").waitFor();
    await q(".gl-pipeline-bar [role=combobox]").getByText(/#75 /).waitFor();
    await button("Back to reviews").click();
    await q('[data-task-empty="search"]').waitFor();
    await button("Saved searches").click();
    await button("Remove saved search Failed API reviews").click();
    await button("Failed API reviews").waitFor({ state: "detached" });
    await page.keyboard.press("Escape");
    await button("Clear search and filters").click();
    await q(".gl-table-title").nth(1).waitFor();
    await button("Open in workspace", pane).click();
    await page.waitForURL((u) => u.hash.includes("ws=pagination") && decodeURIComponent(u.hash).includes("chat:" + id));
    await q('[data-chat-thread="' + id + '"]:visible').waitFor();
    assert.equal(calledSend, 0);
    await q(".ws-search").click();
    const jump = page.getByRole("dialog", { name: "Jump to..." });
    await jump.locator("input").first().fill("Jump to this merge request");
    await jump.getByText("Jump to this merge request", { exact: true }).click();
    await dialog.locator(".gl-detail").waitFor();
    await dialog.locator(".review-tabs button").filter({ hasText: "Pipelines" }).click();
    await dialog.locator(".gl-pipeline-bar [role=combobox]").getByText(/#75 /).waitFor();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    const sending = page.waitForRequest((r) => r.url().endsWith("/api/thread/send"));
    await button("Send", pane).click();
    const sent = (await sending).postDataJSON();
    assert.equal(sent.id, id);
    assert.equal(sent.attachments.length, 2);
    assert.ok(sent.attachments.some((a) => a.content.includes("trace 752")));
    await pane
      .locator('[data-native-chat-message-author="agent"]')
      .filter({ hasText: "Keep my existing draft." })
      .waitFor();
    assert.equal(calledSend, 1);
    await button("Hide chat", pane).click();
    await scope("Jira");
    await card("APP-4120").click();
    await button("Find merge requests for APP-4120").click();
    await button("Back to APP-4120 in Jira").waitFor();
    await q(".gl-table-title").first().waitFor();
    assert.equal(lastQueue().query, "APP-4120");
    assert.equal(lastQueue().action, "all");
    assert.equal(lastQueue().mergeRequestFilter.state, "all");
    assert.equal(lastQueue().account.siteId, "office");
    assert.deepEqual(lastQueue().projectIds, ["atlas"]);
    await button("Back to APP-4120 in Jira").click();
    await q(".jira-page-body")
      .getByRole("heading", { name: /Replace withState/ })
      .waitFor();
    assert.deepEqual(errors, []);
    console.log("GitLab MR filters, discussions, permissions, pipelines, draft chat and space isolation passed");
  } catch (error) {
    await screenshot("failure");
    throw error;
  } finally {
    await browser?.close();
    await preview.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
