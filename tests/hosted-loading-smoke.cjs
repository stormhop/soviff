const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { connectSpaces, emptyMergeCard } = require("./lib/task-navigation.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-requests-", process.env, { fixture: "demo" });
  let browser, page, block;
  const shot = async (label) => {
    if (!page || !process.env.SMOKE_SHOTS) return;
    await fs.mkdir(process.env.SMOKE_SHOTS, { recursive: true });
    await page.screenshot({
      path: path.join(process.env.SMOKE_SHOTS, label + ".png"),
      animations: "disabled",
    });
  };
  try {
    browser = await (process.env.WEBKIT ? webkit : chromium).launch();
    page = await browser.newPage({ viewport: { width: 1370, height: 840 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(7500);
    await page.addInitScript(() => {
      const now = Date.now.bind(Date);
      let offset = 0;
      Date.now = () => now() + offset;
      window.expireLists = () => {
        offset += 15000;
      };
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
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
    await connectSpaces(preview.url, { GitLab: "office", GitHub: "hub" });
    const q = (s) => page.locator(s);
    const button = (name, root = page) => root.getByRole("button", { name, exact: true });
    const main = q(".tasks-page");
    const header = main.locator(".section-header");
    const box = main.locator(".task-results");
    const accounts = [
      { id: "office", provider: "GitLab", host: "gitlab.example.test", login: "alice" },
      { id: "hub", provider: "GitHub", host: "github.com", login: "bob" },
    ];
    await page.route("**/api/integrations/accounts", (r) => r.fulfill({ json: { accounts } }));
    await page.route("**/api/hosted/source", (r) => r.fulfill({ json: "GitLab" }));
    let empty = false;
    await page.route("**/api/hosted/inbox**", async (route) => {
      const op = route.request().url().split("/api/hosted/inbox")[1];
      const data = route.request().postDataJSON();
      const { provider } = data;
      const isIssue = op.startsWith("/issue");
      const lab = provider === "GitLab";
      const state = data.issueFilter?.state || data.mergeRequestFilter?.state || "opened";
      const row = {
        provider,
        id: lab && !isIssue ? "!77" : "#77",
        number: 77,
        repo: "team/app",
        kind: isIssue ? "Issue" : lab ? "MR" : "PR",
        title: provider + " " + (isIssue ? "issue" : "review") + " " + state,
        projectId: "atlas",
        state: "opened",
        branch: "fix",
        targetBranch: "main",
        author: "alice",
        body: "Test description",
        labels: [],
        assignees: [],
        reviewers: [],
        updated: new Date().toISOString(),
        url:
          "https://" +
          (lab ? "gitlab.example.test" : "github.com") +
          "/team/app/" +
          (isIssue ? "issues" : lab ? "-/merge_requests" : "pull") +
          "/77",
      };
      const json = (value) => route.fulfill({ json: value });
      if (op === "/issue") return json(row);
      if (op === "/issue/discussion") return json({ reactions: [], comments: [] });
      if (!op || op === "/issues") {
        if (block) await block.wait;
        return json(empty ? [] : [row]);
      }
      if (op === "/card") return json(emptyMergeCard);
      if (op === "/detail") return json({ item: row, comments: [], checks: [], approvals: 0, reviewers: [] });
      if (op === "/pipelines") return json({ pipelines: [], hasMore: false });
      return json([]);
    });
    function hold() {
      let release;
      const wait = new Promise((r) => (release = r));
      block = { wait, release };
    }
    function resume() {
      block?.release();
      block = undefined;
    }
    const settled = async () => {
      await page.locator('.task-results[aria-busy="false"]').waitFor();
      assert.equal(await box.locator("[inert],[data-stale],[role=progressbar]").count(), 0);
      assert.equal(await button("Refresh", main).count(), 1);
    };
    const loading = async (label, stale = true) => {
      await box.getByRole("progressbar", { name: "Loading…" }).waitFor();
      if (stale) {
        await box.locator(".gl-body[data-stale][inert]").waitFor();
        const actual = await box
          .locator(".gl-body")
          .evaluate((el) => [getComputedStyle(el).filter, getComputedStyle(el).pointerEvents]);
        assert.match(actual[0], /blur\(/);
        assert.equal(actual[1], "none");
      }
      if (label) await shot(label);
      resume();
      await settled();
    };
    const tab = async (name) =>
      main
        .locator(".gl-state-tabs button")
        .getByText(name, { exact: true })
        .or(main.locator(".gl-state-tabs button").filter({ hasText: new RegExp("^" + name + "$") }))
        .first()
        .click();
    for (const provider of ["GitLab", "GitHub"]) {
      hold();
      await page.goto(preview.url + "/?provider=" + provider + "#screen=tasks&source=" + provider);
      await main.locator(".gl-state-tabs").waitFor();
      await loading(provider + "-initial", false);
      await page.locator(".ws-sidebar").getByText("Входящие", { exact: true }).waitFor();
      assert.equal(await header.locator("[data-slot=toggle-group-item] .lucide-git-pull-request").count(), 1);
      assert.equal(await header.locator("[data-slot=toggle-group-item] .lucide-circle-dot").count(), 1);
      for (const kind of ["review", "issue"]) {
        if (kind === "issue") {
          hold();
          await header.getByText("Issues", { exact: true }).click();
          await loading(provider + "-issue-initial", false);
        }
        const controls = main.locator(".gl-toolbar");
        assert.doesNotMatch(await controls.innerText(), /[а-яё]/i);
        const seen = new Set([kind === "issue" ? "All" : "Open"]);
        for (const state of kind === "issue"
          ? ["Closed", "All", "Open", "Closed"]
          : ["Merged", "All", "Open", "Merged"]) {
          if (seen.has(state)) {
            if (state === (kind === "issue" ? "All" : "Open")) {
              await tab(state);
              await main
                .locator(".gl-table-title")
                .filter({ hasText: kind === "issue" ? "issue all" : "review opened" })
                .waitFor();
              await settled();
              continue;
            }
            await page.evaluate(() => window.expireLists());
          }
          seen.add(state);
          hold();
          await tab(state);
          await loading(
            state === (kind === "issue" ? "Closed" : "All") ? provider + "-" + kind + "-loading" : undefined,
          );
          assert.doesNotMatch(await box.innerText(), /[а-яё]/i);
        }
        hold();
        await button("Refresh", header).click();
        await loading();
        if (kind === "review") {
          await main.locator(".gl-table-title").first().click();
          await main.locator(".gl-new-comment").waitFor();
          await button("More actions", main.locator(".review-bar")).click();
          assert.equal(await page.getByRole("menuitem", { name: "Refresh", exact: true }).count(), 1);
          await page.keyboard.press("Escape");
          await page.getByRole("menu").waitFor({ state: "detached" });
          assert.equal(await main.getByRole("button", { name: /workspace|Add project/i }).count(), 0);
          assert.doesNotMatch(await main.locator(".review-detail").innerText(), /[а-яё]/i);
          await button("Chat", main.locator(".review-bar")).click();
          const modal = page.getByRole("dialog");
          await modal.getByLabel("Agent context").waitFor();
          assert.equal(
            await modal.getByRole("button", { name: /new workspace|create workspace/i }).count(),
            0,
          );
          assert.doesNotMatch(await modal.innerText(), /[а-яё]/i);
          await page.keyboard.press("Escape");
          await button("Back to reviews").click();
          await settled();
        } else {
          await main.locator(".gl-table-title").first().click();
          const issue = page.locator(".issue-detail");
          await button("Chat", issue).waitFor();
          assert.doesNotMatch(await issue.innerText(), /[а-яё]/i);
          await button("Back", issue).click();
          await issue.waitFor({ state: "detached" });
          await main.locator(".gl-table-title").first().waitFor();
          empty = true;
          await button("Refresh", header).click();
          await main.locator("[data-task-empty]").waitFor();
          assert.equal(await button("Refresh", main).count(), 1);
          empty = false;
        }
      }
    }
    assert.deepEqual(errors, []);
    console.log(
      "GitLab and GitHub in Russian UI: English controls, fresh and cached loading, blur, one refresh and chat-only actions passed",
    );
  } catch (e) {
    await shot("loading-failure");
    throw e;
  } finally {
    block?.release();
    await browser?.close();
    await preview.close();
  }
}
smoke().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
