const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { connectSpaces, emptyMergeCard } = require("./lib/task-navigation.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-mr-tools-", process.env, { fixture: "jira" });
  const dir = process.env.SMOKE_SHOTS;
  let page, browser;
  const shot = async (label) => {
    if (!page || !dir) return;
    await fs.mkdir(dir, { recursive: true });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: path.join(dir, "mr-" + label + ".png"), animations: "disabled" });
  };
  try {
    browser = await (process.env.WEBKIT ? webkit : chromium).launch();
    page = await browser.newPage({ viewport: { width: 1490, height: 920 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(11000);
    const errors = [],
      writes = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const host = "gitlab.example.test";
    const sha = "a".repeat(40),
      base = "b".repeat(40),
      start = "c".repeat(40);
    const row = {
      id: "!72",
      number: 72,
      projectId: "atlas",
      repo: "team/atlas",
      provider: "GitLab",
      kind: "MR",
      title: "Add a workspace switcher",
      state: "opened",
      branch: "topics/switcher",
      targetBranch: "main",
      headSha: sha,
      url: "https://" + host + "/team/atlas/-/merge_requests/72",
      body: "Initial body",
      author: "alex",
      assignees: [],
      reviewers: [],
      labels: [],
      created: new Date().toISOString(),
      updated: new Date().toISOString(),
      participants: { alex: { name: "Alex Morgan" } },
      fork: true,
    };
    const settings = {
      title: row.title,
      state: "opened",
      updated: row.updated,
      draft: false,
      squash: false,
      removeSourceBranch: false,
      forceRemove: false,
      discussionLocked: false,
      allowCollaboration: false,
      mergeAfter: "",
      milestoneId: 0,
      baseSha: base,
      startSha: start,
    };
    const large = "src/generated/records.ts";
    const lines = 90000;
    const patch =
      "@@ -0,0 +1," +
      lines +
      " @@\n" +
      Array.from({ length: lines }, (_, i) => "+export const item" + (i + 1) + " = " + i + ";").join("\n");
    const files = [
      { path: large, old: large, patch, status: "added" },
      {
        path: "src/new.go",
        old: "src/old.go",
        patch: "@@ -4,2 +8,2 @@\n-func previous() {}\n+func updated() {}\n const answer = 42",
        status: "renamed",
      },
      { path: "src/collapsed.py", old: "src/collapsed.py", patch: "", collapsed: true, status: "modified" },
      ...Array.from({ length: 1200 }, (_, i) => ({
        path: "src/lib/part-" + i + ".ts",
        status: "modified",
        patch: "@@ -1 +1 @@\n-const x = 1;\n+const y = 2;",
      })),
    ];
    const comments = [
      {
        id: "at-line",
        path: large,
        line: 48107,
        context: "Line 48107",
        text: "Look here",
        messages: [{ author: "alex", body: "Look here", createdAt: row.updated }],
      },
    ];
    await page.request.post(preview.url + "/api/settings/set", {
      data: {
        patch: {
          onboarding: { done: true },
          uiLanguage: "ru",
          themeMode: "dark",
          darkTheme: "github-dimmed",
        },
      },
    });
    await connectSpaces(preview.url, { GitLab: "office", Jira: "server:demo" });
    const avatar = await page.request.get(
      preview.url +
        "/api/jira/avatar?" +
        new URLSearchParams({
          site: "server:demo",
          url: "/secure/useravatar?ownerId=alex",
        }),
    );
    assert.ok(avatar.ok());
    await page.route("**/api/gitlab/image?**", async (route) => {
      const params = new URL(route.request().url()).searchParams;
      if (
        params.get("siteId") === "office" &&
        params.get("jiraSiteId") === "server:demo" &&
        params.get("user") === "alex" &&
        params.get("host") === host &&
        params.get("spaceId")
      )
        return route.fulfill({ contentType: "image/png", body: await avatar.body() });
      return route.fulfill({ status: 404 });
    });
    await page.route("**/api/integrations/accounts", (r) =>
      r.fulfill({ json: { accounts: [{ id: "office", provider: "GitLab", host, login: "me" }] } }),
    );
    await page.route("**/api/hosted/source", (r) => r.fulfill({ json: "GitLab" }));
    await page.route("**/api/hosted/inbox**", async (route) => {
      const op = route.request().url().split("/api/hosted/inbox")[1];
      const data = route.request().postDataJSON();
      const json = (v) => route.fulfill({ json: v });
      if (op === "") return json([row]);
      if (op === "/card")
        return json({
          ...emptyMergeCard,
          merge: {
            ...emptyMergeCard.merge,
            allowed: settings.squash,
            status: settings.draft ? "draft_status" : "mergeable",
          },
        });
      if (op === "/detail")
        return json({
          item: row,
          mergeSettings: settings,
          title: row.title,
          state: row.state,
          headRefName: row.branch,
          comments,
          approvals: 0,
          reviewers: [],
          checks: [],
        });
      if (op === "/pipelines") return json({ pipelines: [{ id: 5, sha, status: "success", ref: row.branch }], hasMore: false });
      if (op === "/commits")
        return json({
          commits: [
            {
              sha,
              author: "Alex Morgan",
              date: row.updated,
              login: "alex",
              message: "Implement switching\n\nRestore keyboard focus and test activation.",
            },
            { sha: base, author: "Developer", date: row.updated, message: "Fix title" },
          ],
        });
      if (op === "/options")
        return json(
          data.id === "targetBranch"
            ? [{ name: "stable" }, { name: "main" }]
            : [{ id: 77, name: "Release 1" }],
        );
      if (op === "/diff") return json(data.commitSha ? [{ path: "src/focus.ts", old: "src/focus.ts", status: "modified", patch: "@@ -1 +1 @@\n-blur();\n+focus();" }] : files);
      if (op === "/file") return json("@@ -1 +1 @@\n-print(42)\n+print(21)");
      if (op === "/merge") {
        writes.push(data);
        settings.state = "merged";
        row.state = "merged";
        return json(true);
      }
      if (op === "/inline" || op === "/edit") {
        assert.equal(data.expectedSha, sha);
        assert.equal(data.account.siteId, "office");
        assert.equal(data.offset, 72);
        assert.equal(data.name, "team/atlas");
        writes.push(data);
        if (data.mergeEdit) {
          assert.equal(data.mergeEdit.updated, settings.updated);
          Object.assign(settings, data.mergeEdit, { updated: new Date().toISOString() });
          if (settings.stateEvent) settings.state = settings.stateEvent === "close" ? "closed" : "opened";
          row.title = (settings.draft ? "Draft: " : "") + settings.title;
          row.state = settings.draft ? "Draft" : settings.state;
          if (data.mergeEdit.description !== undefined) row.body = data.mergeEdit.description;
          if (data.mergeEdit.targetBranch) row.targetBranch = data.mergeEdit.targetBranch;
          row.updated = settings.updated;
        }
        return json(true);
      }
      return route.fulfill({ status: 404 });
    });
    const button = (name, root = page) => root.getByRole("button", { name, exact: true });
    const chooseAction = async (name) => {
      await page.locator(".review-bar").getByRole("button", { name: "More actions", exact: true }).click();
      await page.getByRole("menuitem", { name, exact: true }).click();
    };
    const actionCount = async (name) => {
      await page.locator(".review-bar").getByRole("button", { name: "More actions", exact: true }).click();
      await page.getByRole("menuitem", { name: "Copy link", exact: true }).waitFor();
      const count = await page.getByRole("menuitem", { name, exact: true }).count();
      await page.keyboard.press("Escape");
      await page.getByRole("menu").waitFor({ state: "detached" });
      return count;
    };
    const written = async (draft) => {
      for (let i = 0; i < 100 && writes.at(-1)?.mergeEdit?.draft !== draft; i++) await page.waitForTimeout(50);
      assert.equal(writes.at(-1).mergeEdit.draft, draft);
      await page.locator(".review-bar [aria-busy]").waitFor({ state: "detached" });
    };
    const tab = (name) => page.locator(".review-tabs button").filter({ hasText: name }).click();
    const modal = page.getByRole("dialog");
    await page.goto(preview.url + "/#screen=tasks&source=GitLab");
    await page.locator(".gl-table-title").first().click();
    await chooseAction("Mark as draft");
    await written(true);
    assert.equal(await actionCount("Mark as ready"), 1);
    assert.equal(writes.at(-1).mergeEdit.draft, true);
    await shot("draft");
    await chooseAction("Mark as ready");
    await written(false);
    assert.equal(await actionCount("Mark as draft"), 1);
    assert.equal(writes.at(-1).mergeEdit.draft, false);
    await chooseAction("Edit merge request");
    await modal.getByRole("textbox", { name: /^Title/ }).fill("Make the switcher accessible");
    await modal.getByLabel("Description", { exact: true }).fill("Updated summary");
    await modal.getByRole("button", { name: /^Target branch: / }).click();
    await page.getByRole("option", { name: "stable", exact: true }).click();
    await modal.getByRole("button", { name: /^Milestone: / }).click();
    await page.getByRole("option", { name: "Release 1" }).click();
    for (const name of [
      "Squash commits when merging",
      "Delete source branch when merged",
      "Limit comments to project members",
    ])
      await modal.getByRole("checkbox", { name }).click();
    await modal.getByRole("button", { name: "Merge after", exact: true }).click();
    const calendar = page.getByRole("dialog", { name: "Merge after", exact: true });
    await calendar.locator('[role="gridcell"] button:focus').waitFor();
    await page.keyboard.press("PageDown");
    await page.keyboard.press("Home");
    const day = await page.evaluate(() => document.activeElement.getAttribute("aria-label"));
    await page.keyboard.press("Enter");
    const time = calendar.getByRole("textbox", { name: "Time" });
    await time.fill("18:45");
    await shot("calendar");
    await time.press("Enter");
    await calendar.waitFor({ state: "detached" });
    const mergeAfter = new Date(day + " 18:45").toISOString();
    await shot("settings");
    await button("Save changes", modal).click();
    await modal.waitFor({ state: "detached" });
    await page.getByText("Updated summary", { exact: true }).waitFor();
    assert.deepEqual(Object.keys(writes.at(-1).mergeEdit).sort(), [
      "description",
      "discussionLocked",
      "mergeAfter",
      "milestoneId",
      "removeSourceBranch",
      "squash",
      "targetBranch",
      "title",
      "updated",
    ]);
    assert.equal(writes.at(-1).mergeEdit.milestoneId, 77);
    assert.equal(writes.at(-1).mergeEdit.mergeAfter, mergeAfter);
    await tab("Commits");
    const commits = page.locator(".review-commits");
    await commits.getByRole("heading", { name: /^[A-Z][a-z]{2} \d{1,2}, \d{4}$/ }).waitFor();
    assert.equal(await commits.getByText("Restore keyboard focus and test activation.").count(), 0);
    await commits.getByRole("img", { name: "Passed" }).or(commits.getByLabel("Passed")).first().waitFor();
    await commits.locator(".gl-avatar img").evaluate((image) => image.decode());
    assert.ok(await commits.locator(".gl-avatar img").evaluate((image) => image.naturalWidth > 0));
    assert.deepEqual(await commits.locator(".gl-avatar").allTextContents(), ["", "DE"]);
    await shot("commits");
    await commits.getByRole("button", { name: "Implement switching" }).click();
    const commit = page.getByRole("region", { name: "Commit " + sha.slice(0, 8) });
    await commit.getByText("Restore keyboard focus and test activation.").waitFor();
    await commit.locator('[data-line="1"]').getByText("focus();").waitFor();
    assert.equal(await commit.getByRole("button", { name: /Comment on line/ }).count(), 0);
    await shot("commit");
    await page.keyboard.press("Escape");
    await commit.waitFor({ state: "detached" });
    assert.ok(await commits.getByText("Fix title").isVisible(), "Escape returns to the commit list");
    const began = Date.now();
    await tab("Changes");
    const code = page.locator(".review-file .review-code");
    await code.locator('[data-line="1"] .shiki-tok').first().waitFor();
    const ready = Date.now() - began;
    const heights = new Set();
    let maxRows = 0;
    const show = (line) => code.evaluate((el, top) => (el.scrollTop = top), Math.max(0, 62 + (line - 1) * 20 - 100));
    for (const fraction of [0, 0.5, 1, 0.19, 0.87, 1]) {
      const line = fraction === 1 ? lines : Math.round(fraction * lines) + 1;
      await show(line);
      await code
        .locator('[data-line="' + line + '"] .shiki-tok')
        .first()
        .waitFor();
      const metrics = await code.evaluate((el) => [
        el.scrollHeight,
        el.querySelectorAll(".review-code-line").length,
      ]);
      heights.add(metrics[0]);
      maxRows = Math.max(maxRows, metrics[1]);
    }
    assert.equal(heights.size, 1);
    assert.ok(maxRows < 100);
    await code.locator(".review-file-sticky").getByText("records.ts").waitFor();
    await shot("large-end");
    await button("Comment on line " + lines).click();
    const comment = page.getByRole("textbox", { name: "Line comment" });
    await comment.fill("Last line comment");
    const goFile = (path) => page.locator('.review-files [data-path="' + path + '"]').click();
    const filter = page.getByRole("textbox", { name: "Filter files" });
    await filter.fill("new.go");
    await goFile("src/new.go");
    await code.locator('[data-kind="del"] .shiki-tok').first().waitFor();
    await filter.fill("");
    await page.locator(".review-files > .scrollbar-sleek").evaluate((el) => (el.scrollTop = 0));
    await goFile(large);
    await button("Next file").click();
    await code.locator(".review-file-header").getByText("src/lib/part-0.ts").first().waitFor();
    await show(lines);
    assert.equal(await comment.inputValue(), "Last line comment");
    await button("Add comment").click();
    await comment.waitFor({ state: "hidden" });
    assert.deepEqual(writes.at(-1).position, {
      baseSha: base,
      startSha: start,
      oldPath: large,
      newPath: large,
      newLine: lines,
    });
    await filter.fill("src/new.go");
    await goFile("src/new.go");
    for (const [kind, position] of [
      ["del", { oldLine: 4 }],
      ["add", { newLine: 8 }],
      ["context", { oldLine: 5, newLine: 9 }],
    ]) {
      const line = code.locator('[data-kind="' + kind + '"]');
      await line.hover();
      await line.getByRole("button").click();
      await comment.fill("Check " + kind);
      await page.locator(".review-diff-toolbar").getByText("1 / 1", { exact: true }).waitFor();
      if (kind === "context") await shot("comment");
      await button("Add comment").click();
      await comment.waitFor({ state: "hidden" });
      assert.deepEqual(writes.at(-1).position, {
        baseSha: base,
        startSha: start,
        oldPath: "src/old.go",
        newPath: "src/new.go",
        ...position,
      });
    }
    await filter.fill("collapsed.py");
    await goFile("src/collapsed.py");
    await button("Load full diff").click();
    await code.locator(".shiki-tok").first().waitFor();
    await filter.fill("");
    const tree = page.locator(".review-files > .scrollbar-sleek");
    await tree.evaluate((el) => (el.scrollTop = 24 * 1190));
    await goFile("src/lib/part-1199.ts");
    await code.locator(".review-file-header").getByText("part-1199.ts").first().waitFor();
    await button("Collapse src/lib/part-1199.ts").first().click();
    await button("Expand src/lib/part-1199.ts").first().waitFor();
    await tab("Overview");
    await page.getByRole("button", { name: /records.ts:48107/ }).click();
    await code.locator('[data-target][data-line="48107"] .shiki-tok').first().waitFor();
    await code.locator(".review-thread").getByText("Look here", { exact: true }).waitFor();
    await shot("thread");
    row.title = "18.0.x/APP-10410: a numeric field with a list of allowed values in an object makes the application login respond with an unexpected server error";
    await chooseAction("Refresh");
    await page.locator(".review-bar h2").getByText(row.title).waitFor();
    const bars = () => page.locator(".review-detail").evaluate((root) => [".review-bar", ".review-bar h2", ".review-bar .gl-review-actions", ".review-tabs", ".review-tabs [data-slot=toggle-group-item]:last-child"].map((selector) => {
      const { x, y, width, height } = root.querySelector(selector).getBoundingClientRect();
      return [x, y, width, height].map(Math.round);
    }));
    for (const width of [1490, 1000]) {
      await page.setViewportSize({ width, height: 920 });
      await tab("Overview");
      await page.waitForTimeout(150);
      const steady = await bars();
      assert.equal(steady[0][3], 44);
      for (const name of ["Commits", "Pipelines", "Changes", "Overview"]) {
        await tab(name);
        await page.waitForTimeout(80);
        assert.deepEqual(await bars(), steady, name + " moves the header at " + width);
      }
      await shot("header-" + width);
    }
    await page.setViewportSize({ width: 1490, height: 920 });
    await tab("Overview");
    assert.equal(writes.length, 7);
    for (const event of ["close", "reopen"]) {
      await chooseAction("Edit merge request");
      await modal.getByRole("checkbox", { name: new RegExp(event + " this merge request", "i") }).click();
      await button("Save and " + event, modal).click();
      await modal.waitFor({ state: "detached" });
      assert.equal(writes.at(-1).mergeEdit.stateEvent, event);
      assert.equal(await actionCount("Mark as draft"), event === "close" ? 0 : 1);
    }
    await button("Squash and merge").click();
    const remove = modal.getByRole("checkbox", { name: "Delete source branch when merged" });
    assert.ok(await remove.isChecked());
    await remove.click();
    await modal.getByLabel("Squash commit message", { exact: true }).fill("Combined change");
    await modal.getByLabel("Merge commit message", { exact: true }).fill("Merge work");
    await shot("merge");
    assert.equal(writes.length, 9);
    await button("Confirm merge", modal).click();
    await modal.waitFor({ state: "detached" });
    assert.equal(writes.at(-1).action, "squash");
    assert.equal(writes.at(-1).expectedSha, sha);
    assert.deepEqual(writes.at(-1).mergeOptions, {
      updated: settings.updated,
      removeSourceBranch: false,
      squashCommitMessage: "Combined change",
      mergeCommitMessage: "Merge work",
    });
    assert.deepEqual(errors, []);
    console.log(
      "GitLab drafts, edit, commits, inline positions, discussion anchors, expanded patch, close, reopen and merge passed",
      JSON.stringify({ lines, files: files.length, maxRows, height: [...heights][0], readyMs: ready }),
    );
  } catch (error) {
    await shot("tools-failure");
    throw error;
  } finally {
    await browser?.close();
    await preview.close();
  }
}
smoke().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
