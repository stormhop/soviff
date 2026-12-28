const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { emptyMergeCard, connectSpaces } = require("./lib/task-navigation.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-events-", process.env, { fixture: "demo" });
  const shots = process.env.SMOKE_SHOTS;
  let browser;
  try {
    browser = await (process.env.WEBKIT ? webkit : chromium).launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 640 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(7000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const shot = async (name) => {
      if (!shots) return;
      await fs.mkdir(shots, { recursive: true });
      await page.screenshot({ path: path.join(shots, "events-" + name + ".png") });
    };
    const post = (method, data) => page.request.post(preview.url + "/api/" + method, { data });
    await post("settings/set", { patch: { uiLanguage: "en", themeMode: "light", onboarding: { done: true } } });
    const home = { id: "home", name: "A space with a rather long name", color: "green", icon: "home", accounts: {}, pausedAccounts: { GitLab: "lab", Jira: "site" } };
    await connectSpaces(preview.url, { GitLab: "lab", Jira: "site" }, [home]);
    const event = { workspaceId: "", threadId: "", tabId: "", resolvedAt: "", readAt: "", spaceId: "default", accountId: "lab", projectId: "atlas", context: "team/atlas" };
    let events = [
      { ...event, id: "a", service: "GitLab", kind: "service.comment", item: "!7", actor: "Review bot", count: 3, title: "APP-7 Paginate results", body: "<!-- id --> **[low] Check** `limit`", url: "https://gitlab.example.test/team/atlas/-/merge_requests/7#note_5", createdAt: new Date().toISOString() },
      { ...event, id: "b", service: "Jira", accountId: "site", kind: "service.status", item: "APP-9", context: "APP", actor: "Ann", title: "Slow report", body: "To do → In review", url: "https://jira.example.test/browse/APP-9", createdAt: new Date(Date.now() - 60000).toISOString() },
    ];
    const changes = [];
    const rows = Array.from({ length: 4 }, (_, i) => ({ provider: "GitLab", kind: "MR", repo: "team/atlas", projectId: "atlas", id: "!" + (i + 7), number: i + 7, title: "APP-" + (i + 7) + " Paginate results", state: "opened", author: "kim", assignees: [], reviewers: [], labels: [], branch: "b" + i, targetBranch: "main", checks: "success", updated: new Date().toISOString(), url: "https://gitlab.example.test/team/atlas/-/merge_requests/" + (i + 7), body: "" }));
    await page.route("**/api/activity/list", (r) => r.fulfill({ json: events }));
    await page.route("**/api/activity/unread", (r) => r.fulfill({ json: events.filter((item) => !item.readAt).length }));
    await page.route("**/api/activity/change", (r) => {
      const { action, ids } = r.request().postDataJSON();
      changes.push([action, ...ids]);
      events = events.map((item) => (ids.includes(item.id) ? { ...item, readAt: "2026-12-26T10:00:00Z" } : item));
      return r.fulfill({ json: true });
    });
    await page.route("**/api/integrations/accounts", (r) => r.fulfill({ json: { accounts: [{ id: "lab", login: "me", host: "a-long-gitlab-server.example.test", provider: "GitLab" }] } }));
    const jira = { connected: true, sites: [{ id: "site", siteUrl: "https://a-very-long-jira-server.example.test", email: "", displayName: "jira · Me", authType: "server" }] };
    await page.route("**/api/integrations/jira/status", (r) => r.fulfill({ json: jira }));
    await page.route("**/api/integrations/status", (r) => r.fulfill({ json: { github: {}, gitlab: {}, jira } }));
    await page.route("**/api/integrations/events-status", (r) => r.fulfill({ json: { GitLab: "No access" } }));
    await page.route("**/api/hosted/source", (r) => r.fulfill({ json: "GitLab" }));
    await page.route("**/api/hosted/inbox**", (r) => r.fulfill({ json: r.request().url().endsWith("/inbox") ? rows : r.request().url().endsWith("/detail") ? { headRefName: "b0", comments: [], checks: [], reviewers: [], approvals: 0 } : r.request().url().endsWith("/card") ? emptyMergeCard : r.request().url().endsWith("/pipelines") ? { pipelines: [], hasMore: false } : [] }));

    await page.goto(preview.url);
    const footer = page.locator(".ws-footer");
    await footer.getByRole("button", { name: "Activity inbox" }).click();
    const inbox = page.getByRole("region", { name: "Activity inbox" });
    const comment = inbox.getByRole("listitem").filter({ hasText: "APP-7" });
    await comment.getByText("New comments: 3 · Review bot").waitFor();
    await comment.getByText("[low] Check limit", { exact: true }).waitFor();
    await comment.getByText("My space · team/atlas !7").waitFor();
    await inbox.getByRole("listitem").filter({ hasText: "Slow report" }).getByText("Status changed · Ann").waitFor();
    await shot("inbox");
    await inbox.getByRole("button", { name: "Filter activity" }).click();
    await page.getByRole("menuitem", { name: "Jira", exact: true }).click();
    await comment.waitFor({ state: "detached" });
    await inbox.getByRole("button", { name: "Filter activity" }).click();
    await page.getByRole("menuitem", { name: "All sources" }).click();
    await comment.click();
    await page.getByRole("dialog").getByRole("heading", { name: "APP-7 Paginate results" }).last().waitFor();
    assert.deepEqual(changes, [["read", "a"]]);
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "detached" });

    const list = page.locator(".gl-scroll");
    await list.locator(".gl-table-title").first().waitFor();
    for (let height = 400; height <= 640; height += 4) {
      await page.setViewportSize({ width: 1280, height });
      const state = await list.evaluate((node) => {
        const rows = [...node.querySelectorAll("[data-mr]")];
        return { extra: node.scrollHeight - node.clientHeight, hidden: rows.at(-1).getBoundingClientRect().bottom - node.getBoundingClientRect().bottom };
      });
      assert.ok(state.extra <= 0 || state.hidden > 0, "a fully visible list must not scroll " + JSON.stringify({ height, ...state }));
    }

    await page.goto(preview.url + "/#screen=settings&sec=space-default");
    const shown = page.locator('[data-settings-section="gitlab"]').getByRole("switch", { name: "Show events in Activity inbox" });
    await page.getByRole("alert").getByText("No access").waitFor();
    await shown.click();
    await page.getByRole("alert").getByText("No access").waitFor({ state: "detached" });
    await shot("settings");
    const saved = (await (await post("settings/get", {})).json()).spaces[0];
    assert.deepEqual(saved.mutedEvents, { GitLab: true });

    assert.deepEqual(errors, []);
    console.log("Service events and quiet lists passed");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
