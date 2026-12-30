const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { chooseSource, connectSpaces } = require("./lib/task-navigation.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-conversation-", process.env, { fixture: "demo" });
  const dir = process.env.SMOKE_SHOTS;
  let browser, page;
  const shot = async (label) => {
    if (!dir || !page) return;
    await fs.mkdir(dir, { recursive: true });
    await page.mouse.move(1, 1);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: path.join(dir, "pull-" + label + ".png"), animations: "disabled" });
  };
  try {
    browser = await (process.env.WEBKIT ? webkit : chromium).launch();
    page = await browser.newPage({ viewport: { width: 1500, height: 970 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(7500);
    const errors = [], writes = [], issueComments = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    const settings = (patch) => page.request.post(preview.url + "/api/settings/set", { data: { patch } });
    await settings({ uiLanguage: "en", themeMode: "light", onboarding: { done: true } });
    await connectSpaces(preview.url, { GitHub: "hub" });
    const now = Date.now();
    const ago = (minutes) => new Date(now - minutes * 60000).toISOString();
    const url = "https://github.com/team/atlas/pull/105";
    const sha = "65ed457" + "1".repeat(33);
    const target = "frontend/src/WorkspaceSwitcher.tsx";
    const patch = "@@ -10,3 +10,5 @@\n function showRecent() {\n-  toggle()\n+  if (state.open) close()\n+  else openSwitcher()\n+  focusTrigger()\n }";
    const row = {
      provider: "GitHub", kind: "PR", repo: "team/atlas", projectId: "atlas", id: "#105", number: 105,
      title: "Add a quick switcher for recent workspace folders", state: "open", author: "maya",
      assignees: [], reviewers: ["coderabbitai", "alex"], labels: ["desktop", "accessibility"],
      labelColors: { desktop: "54aeff", accessibility: "8757ef" }, branch: "feat/recent-workspaces",
      targetBranch: "main", fork: true, checks: "PENDING", openThreads: 1, notesCount: 3, created: ago(110), updated: ago(5), url,
      body: [
        "## Summary", "",
        "Switch between recent workspace folders without leaving the editor. Closes [#103](https://github.com/team/atlas/issues/103).", "",
        "## What changed", "",
        "- **Recent paths** are stored separately for each repository.",
        "- **Quick access** from the toolbar and the command palette.",
        "- **Keyboard support** for opening and closing the switcher.", "",
        "## Testing", "", "- [x] Run the frontend test suite", "- [x] Verify keyboard navigation", "- [ ] Confirm the Windows build",
      ].join("\n"),
    };
    const issue = { ...row, kind: "Issue", id: "#103", number: 103, title: "Switch folders without closing the editor", url: "https://github.com/team/atlas/issues/103", branch: "" };
    const comment = (id, body, age) => ({ id, individual: true, messages: [{ id, author: "coderabbitai", bot: true, body, createdAt: ago(age) }] });
    const bot = comment("summary", [
      "<!-- internal bot state -->", "### Review summary", "",
      "The switcher works for known folders. Restore focus when the menu closes.", "",
      "<details><summary>Walkthrough</summary>", "", "| Area | Change |", "| --- | --- |", "| Toolbar | Keyboard control |", "</details>", "",
      "<details><summary>Pre-merge checks · 6 passed</summary>", "", "Accessibility checks are complete.", "</details>", "",
      "> [!WARNING]", "> Some tools did not complete.",
    ].join("\n"), 40);
    const review = comment("review", [
      "## Review comments", "", "### Inline comments", "",
      "<details><summary>🟠 Major · 1</summary>", "", "1. [Restore focus](#discussion_r84)", "",
      "   <details><summary>Architecture context</summary>", "", "   Use the **previous trigger** when the user presses Escape.", "   </details>", "</details>", "",
      "<details><summary>🟡 Minor · 4</summary>", "", "Update the tests.", "</details>",
    ].join("\n"), 34);
    review.reviewState = "COMMENTED";
    const thread = {
      id: "thread", path: target, line: 13, context: patch, canReply: true, canResolve: true, text: "Restore keyboard focus",
      messages: [{ id: "line", url: url + "#discussion_r84", author: "coderabbitai", bot: true, createdAt: ago(33),
        body: "🟠 Major · Functional Correctness · Quick win\n\n**Restore focus after pressing Escape.**\n\nThe active element still points at the hidden menu. Move focus to the trigger before returning." }],
    };
    let approved = false, merged = false;
    const pending = new Set([11, 12]);
    const runs = () => [11, 12].map((id) => ({
      id, sha, ref: row.branch, name: id === 11 ? "Build & Test" : "End-to-end tests", canApprove: pending.has(id),
      needsApproval: pending.has(id), status: pending.has(id) ? "manual" : "success", createdAt: ago(30),
    }));
    const response = (full) => ({
      item: { ...row, headSha: sha, state: merged ? "merged" : "open", checks: "SUCCESS" },
      state: merged ? "merged" : "open",
      headRefName: row.branch, comments: full ? [comment("early", "Earlier feedback", 60), bot, review, thread] : [bot, review, thread], checks: [], approvals: Number(approved),
      approvedBy: approved ? ["alex"] : [], reviewers: row.reviewers,
      approval: { allowed: !merged, sha, approved },
      pull: {
        commits: 1, changedFiles: 2, additions: 42, deletions: 7, conversationCount: 3, mergeMethods: ["squash", "rebase", "merge"],
        defaultMethod: "squash", canMerge: !pending.size && approved, canWrite: true, canLabel: true, canAssign: true, canUpdate: true, canClose: true,
        mergeState: pending.size ? "BLOCKED" : "CLEAN", decision: approved ? "APPROVED" : "REVIEW_REQUIRED", requested: ["alex"],
        owner: "maya", headRepo: "maya/atlas", authorAssociation: "FIRST_TIME_CONTRIBUTOR", participants: ["maya", "alex"], truncated: !full && !approved,
        issues: [{ number: 103, title: issue.title, state: "OPEN", url: issue.url }],
        checks: [...runs().map((r) => ({ id: String(r.id), name: r.name, status: r.needsApproval ? "pending" : "success", required: true })),
          { id: "bot", name: "CodeRabbit", status: "success" }],
        events: [
          { kind: "PullRequestCommit", at: ago(90), actor: "maya", ref: sha, text: row.title },
          { kind: "ReadyForReviewEvent", at: ago(75), actor: "maya" },
        ],
      },
    });
    let requests = 0;
    await page.route("**/api/integrations/accounts", (r) => r.fulfill({ json: { accounts: [{ id: "hub", login: "alex", host: "github.com", provider: "GitHub" }] } }));
    await page.route("**/api/hosted/source", (r) => r.fulfill({ json: "GitHub" }));
    await page.route("**/api/hosted/inbox**", (r) => {
      const op = r.request().url().split("/api/hosted/")[1], data = r.request().postDataJSON();
      assert.equal(data.account.siteId, "hub");
      assert.equal(data.spaceId, "default");
      if (op === "inbox/detail") requests++;
      if (op === "inbox/issue/comment") {
        assert.equal(data.offset, 103);
        assert.equal(data.name, "team/atlas");
        issueComments.push({ id: "8", author: "alex", body: data.text, created: ago(0), reactions: [] });
      }
      if (["inbox/approval", "inbox/pipeline/approve", "inbox/merge", "inbox/pull", "inbox/thread"].includes(op)) {
        writes.push({ op, ...data });
        if (op !== "inbox/thread" && data.action !== "react") assert.equal(data.expectedSha, sha);
        if (op === "inbox/pipeline/approve") pending.delete(data.pipelineId);
        if (op === "inbox/approval") approved = true;
        if (op === "inbox/merge") merged = true;
      }
      const payload = {
        inbox: merged ? [] : [row], "inbox/issues": [issue], "inbox/issue": issue, "inbox/issue/discussion": { reactions: [], comments: issueComments },
        "inbox/detail": response(data.fullDiscussion), "inbox/pipelines": { pipelines: runs(), hasMore: false, headSha: sha, fork: true },
        "inbox/pipeline/jobs": { jobs: [], hasMore: false }, "inbox/commits": { commits: [{ sha, message: row.title, author: "maya", date: ago(90) }] },
        "inbox/diff": [{ path: "README.md", patch: "@@ -1 +1 @@\n-A\n+B" }, { path: target, patch }],
      }[op];
      return r.fulfill({ json: payload ?? true });
    });
    const btn = (name, root = page) => root.getByRole("button", { name, exact: true });
    const view = (name) => page.locator(".review-tabs button").filter({ hasText: name }).click();
    const dialog = page.getByRole("dialog");
    const detail = page.locator(".review-detail");
    const modalBtn = (name) => btn(name, dialog).click();
    const waitForWrite = async (op) => {
      for (let i = 0; i < 80; i++) {
        if (writes.at(-1)?.op === op) return writes.at(-1);
        await page.waitForTimeout(75);
      }
      assert.fail("Missing " + op);
    };
    const layouts = async () => {
      await page.locator(".gl-table-title").first().waitFor();
      await page.evaluate(() => document.fonts.ready);
      return page.evaluate(() => [".section-header [data-slot=toggle-group]", ".gl-titlebar > button:last-child", ".gl-state-tabs [role=combobox]", ".gl-search", ".gl-search-line > [role=combobox]", ".gl-list"].map((selector) => {
        const { x, y, width, height } = document.querySelector(selector).getBoundingClientRect();
        return [x, y, width, height].map(Math.round);
      }));
    };
    await page.goto(preview.url);
    await chooseSource(page, "github");
    for (const width of [1500, 900, 750]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const positions = await layouts();
      await page.locator(".section-header").getByText("Issues", { exact: true }).click();
      assert.deepEqual(await layouts(), positions);
      if (width === 1500) {
        await page.locator(".gl-titlebar").getByLabel("Split view", { exact: true }).click();
        await page.locator(".issue-split .issue-detail").getByRole("heading", { name: new RegExp(issue.title) }).waitFor();
        await shot("issue-split");
        await page.locator(".gl-titlebar").getByLabel("List", { exact: true }).click();
      }
      await page.locator(".section-header").getByText("PR", { exact: true }).click();
      assert.deepEqual(await layouts(), positions);
    }
    await page.setViewportSize({ width: 1500, height: 970 });
    await page.locator(".gl-table-title").first().click();
    await page.locator(".pull-summary").waitFor();
    await btn("Approve workflows to run").waitFor();
    await detail.locator(".review-tabs").getByRole("img", { name: "Waiting for approval" }).waitFor();
    await btn("Load full discussion").click();
    await detail.getByText("Earlier feedback").waitFor();
    const message = detail.locator(".review-message").filter({ hasText: "Earlier feedback" }).first();
    await message.getByText("Earlier feedback").click();
    assert.equal(await message.evaluate((el) => getComputedStyle(el).outlineStyle), "none");
    assert.equal(await message.evaluate((el) => getComputedStyle(el.closest(".review-thread")).outlineStyle), "none");
    await page.keyboard.press("Tab");
    await message.focus();
    assert.equal(await message.evaluate((el) => getComputedStyle(el).outlineStyle), "solid");
    await shot("conversation-light");
    await detail.locator(".gl-linked-issues button").click();
    const issuePage = page.locator(".issue-detail");
    await issuePage.getByRole("heading", { name: new RegExp(issue.title) }).waitFor();
    assert.equal(await dialog.count(), 0);
    await issuePage.getByRole("textbox", { name: "Comment" }).fill("This is related to the current PR.");
    await btn("Comment", issuePage).click();
    await issuePage.locator(".issue-comment").getByText("This is related to the current PR.", { exact: true }).waitFor();
    assert.equal(issueComments.length, 1);
    await shot("issue-page");
    await btn("Back", issuePage).click();
    await issuePage.waitFor({ state: "detached" });
    await detail.locator(".pull-description").waitFor();
    assert.equal(await detail.locator(".pull-check-list .pull-tag").count(), 2);
    const unmerged = btn("Squash and merge", detail);
    assert.ok(await unmerged.isDisabled());
    await detail.locator("summary").filter({ hasText: "Major" }).click();
    await detail.locator("summary").filter({ hasText: "Architecture context" }).click();
    await detail.getByText("previous trigger", { exact: true }).waitFor();
    await shot("bot-open");
    await detail.getByRole("link", { name: "Restore focus" }).click();
    await page.waitForFunction(() => document.activeElement?.dataset.reviewLink?.endsWith("#discussion_r84"));
    assert.equal(await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle), "none");
    assert.deepEqual(await detail.locator(".review-finding").allTextContents(), ["🟠 Major", "Functional Correctness", "Quick win"]);
    assert.equal(await page.locator(".review-code-line[data-kind=add]").count(), 3);
    await detail.getByRole("button", { name: /WorkspaceSwitcher.tsx/ }).click();
    await page.locator(".review-code-line[data-target]").filter({ hasText: "focusTrigger" }).waitFor();
    await shot("files");
    await btn("Comment on line 12").click();
    await page.getByRole("textbox", { name: "Line comment" }).fill("Check this path");
    await detail.locator(".review-files").getByText("README.md", { exact: true }).click();
    await detail.locator('.review-files [data-path="' + target + '"]').click();
    assert.equal(await page.getByRole("textbox", { name: "Line comment" }).inputValue(), "Check this path");
    await btn("Add comment").click();
    const inline = await waitForWrite("inbox/pull");
    assert.equal(inline.path, target);
    assert.equal(inline.reviewLine, 12);
    const discussion = detail.locator(".review-changes .review-thread");
    await discussion.getByText("Restore focus after pressing Escape.").waitFor();
    const discussed = await detail.locator('.review-changes [data-line="13"]').boundingBox();
    const placed = await discussion.boundingBox();
    assert.ok(placed.y >= discussed.y + discussed.height && placed.y < discussed.y + discussed.height + 20);
    await btn("Side by side").click();
    await detail.locator(".review-code-pair").first().waitFor();
    await shot("files-split");
    await btn("Side by side").click();
    await detail.locator(".review-code-pair").first().waitFor({ state: "detached" });
    await view("Commits");
    await page.locator(".review-commits").getByText(row.title).waitFor();
    await view("Checks");
    await btn("Approve workflows to run").click();
    await shot("confirm-ci");
    assert.equal(writes.length, 1);
    await modalBtn("Cancel");
    await view("Conversation");
    await shot("merge-blocked");
    await btn("Approve workflows to run").click();
    await modalBtn("Approve and run");
    await dialog.waitFor({ state: "hidden" });
    assert.deepEqual(writes.filter((w) => w.op === "inbox/pipeline/approve").map((w) => w.pipelineId), [11, 12]);
    await btn("Approve").click();
    await dialog.getByLabel("Review summary").fill("Tested the keyboard interactions.");
    await modalBtn("Approve");
    await btn("Revoke approval").waitFor();
    assert.equal(writes.at(-1).text, "Tested the keyboard interactions.");
    await page.locator(".gl-new-comment").getByText("@coderabbitai").click();
    await page.getByRole("menuitem", { name: "@coderabbitai full review", exact: true }).click();
    const input = page.locator(".gl-new-comment textarea");
    assert.equal(await input.inputValue(), "@coderabbitai full review");
    assert.equal(writes.filter((w) => w.op === "inbox/thread").length, 0);
    const before = requests;
    bot.messages[0].body += "\n\n**Updated automatically**";
    await detail.getByText("Updated automatically").waitFor({ timeout: 75_000 });
    assert.ok(requests > before);
    assert.equal(await input.inputValue(), "@coderabbitai full review");
    assert.equal(await detail.locator("details[open]").count(), 2);
    await input.fill("");
    await page.locator(".review-merge-controls [role=combobox]").click();
    await page.getByRole("option", { name: "Rebase and merge", exact: true }).click();
    await btn("Rebase and merge").click();
    await shot("confirm-merge");
    await modalBtn("Cancel");
    assert.ok(!merged);
    await settings({ uiLanguage: "ru", themeMode: "dark", darkTheme: "github-dimmed" });
    await page.reload();
    await page.locator(".gl-table-title").first().click();
    await page.locator(".pull-summary").waitFor();
    await shot("conversation-dark");
    await page.evaluate(() => document.fonts.ready);
    const tabsTop = () => detail.locator(".review-tabs").evaluate((tabs) => tabs.getBoundingClientRect().top);
    const beforeJump = await tabsTop();
    await detail.locator("summary").filter({ hasText: "Major" }).click();
    await shot("bot-dark");
    await shot("merge-ready");
    assert.equal(await tabsTop(), beforeJump);
    const bars = () => detail.evaluate((root) => [".review-bar", ".review-tabs", ".review-bar h2", ".review-bar .gl-review-actions", ".review-tabs [data-slot=toggle-group-item]:last-child"].map((selector) => {
      const { x, y, width, height } = root.querySelector(selector).getBoundingClientRect();
      return [x, y, width, height].map(Math.round);
    }));
    const steady = await bars();
    for (const name of ["Commits", "Checks", "Files changed", "Conversation"]) {
      await view(name);
      await page.waitForTimeout(80);
      assert.deepEqual(await bars(), steady, name + " moves the header");
    }
    const position = (selector) => detail.locator(selector).first().evaluate((node) => node.getBoundingClientRect().top);
    assert.ok((await position(".pull-summary")) < (await position(".pull-description")));
    assert.ok(await detail.locator(".gl-review-heading h2").evaluate((title) =>
      title.clientHeight <= parseFloat(getComputedStyle(title).lineHeight) + 1));
    assert.ok(await detail.locator(".gl-current-labels .gl-label").evaluateAll((labels) =>
      labels.length === 2 && labels.every((label) => label.scrollWidth <= label.clientWidth + 1)));
    await page.setViewportSize({ width: 850, height: 740 });
    await shot("narrow");
    assert.ok(await detail.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    await page.setViewportSize({ width: 1500, height: 970 });
    await btn("Squash and merge").click();
    await modalBtn("Confirm merge");
    const merge = await waitForWrite("inbox/merge");
    assert.equal(merge.action, "squash");
    assert.equal(merge.targetBranch, "main");
    await dialog.waitFor({ state: "hidden" });
    await detail.locator(".review-bar .gl-state").filter({ hasText: /Merged/ }).waitFor();
    assert.deepEqual(errors, []);
    console.log("GitHub stable lists, CodeRabbit, inline changes, scoped CI approval, refresh and confirmed merge passed");
  } catch (error) {
    await shot("failure");
    throw error;
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch((error) => { console.error(error); process.exitCode = 1; });
