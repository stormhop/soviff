const { demoActivity } = require("./lib/activity.cjs");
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
    const home = { id: "home", name: "A space with a rather long name", color: "green", icon: "home", accounts: { GitHub: "hub" }, pausedAccounts: { GitLab: "lab", Jira: "site" } };
    await connectSpaces(preview.url, { GitLab: "lab", Jira: "site" }, [home]);
    const event = { workspaceId: "", threadId: "", tabId: "", resolvedAt: "", readAt: "", spaceId: "default", accountId: "lab", projectId: "atlas", context: "team/atlas" };
    let events = [
      { ...event, id: "a", service: "GitLab", kind: "service.comment", item: "!7", actor: "Review bot", count: 3, title: "APP-7 Paginate results", body: "<!-- id --> **[low] Check** `limit`", url: "https://gitlab.example.test/team/atlas/-/merge_requests/7#note_5", createdAt: new Date().toISOString() },
      { ...event, id: "b", service: "Jira", accountId: "site", kind: "service.status", item: "APP-9", context: "APP", actor: "Ann", title: "Slow report", body: "To do → In review", url: "https://jira.example.test/browse/APP-9", createdAt: new Date(Date.now() - 60000).toISOString() },
    ];
    const changes = [];
    const rows = Array.from({ length: 4 }, (_, i) => ({ provider: "GitLab", kind: "MR", repo: "team/atlas", projectId: "atlas", id: "!" + (i + 7), number: i + 7, title: "APP-" + (i + 7) + " Paginate results", state: "opened", author: "kim", assignees: [], reviewers: [], labels: [], branch: "b" + i, targetBranch: "main", checks: "success", updated: new Date().toISOString(), url: "https://gitlab.example.test/team/atlas/-/merge_requests/" + (i + 7), body: "" }));
    demoActivity(preview, events);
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

    await page.route("**/api/jira/issue", (r) => r.fulfill({ json: {
      siteId: "site", key: "APP-9", title: "Slow report", description: "Report details", labels: [], attachments: [],
      project: { key: "APP", name: "Atlas" }, issueType: { name: "Bug" }, status: { name: "In review" },
    } }));
    await page.route("**/api/jira/comments", (r) => r.fulfill({ json: [] }));
    await page.route("**/api/jira/transitions", (r) => r.fulfill({ json: [] }));
    await page.goto(preview.url + "/#screen=workspaces&ws=pagination");
    const chat = page.locator('[data-workspace-layout="pagination"]');
    await chat.waitFor();
    const origin = page.url();
    const footer = page.locator(".ws-nav");
    const inboxButton = footer.getByRole("button", { name: "Activity inbox" });
    const unread = inboxButton.locator(".dock-count");
    await unread.waitFor();
    assert.equal(await unread.textContent(), "2");
    assert.equal(await footer.locator('[data-task-source="gitlab"] .dock-count').textContent(), "1");
    assert.equal(await footer.locator('[data-task-source="jira"] .dock-count').textContent(), "1");
    assert.doesNotMatch(await footer.innerText(), /!7|APP-9/);
    const background = (loc) => loc.evaluate((el) => getComputedStyle(el).backgroundColor);
    const badge = await background(unread);
    const [red, green, blue] = badge.match(/\d+/g).map(Number);
    assert.ok(blue > green && green > red, "Unread events use the blue badge of the New tab");
    const label = await inboxButton.boundingBox();
    const count = await unread.boundingBox();
    assert.ok(count.x >= label.x && count.x + count.width <= label.x + label.width);
    assert.equal(await background(inboxButton), "rgba(0, 0, 0, 0)");
    await inboxButton.hover();
    const hover = await background(inboxButton);
    assert.notEqual(hover, "rgba(0, 0, 0, 0)");
    await unread.hover();
    assert.equal(await background(inboxButton), hover);
    assert.equal(await background(unread), badge);
    assert.equal(await unread.evaluate((el) => getComputedStyle(el).outlineStyle), "none");
    await unread.click();
    const inbox = page.getByRole("region", { name: "Activity inbox" });
    await inbox.waitFor();
    const original = await inbox.elementHandle();
    const inboxUrl = page.url();
    assert.match(inboxUrl, /screen=inbox/);
    const sameBackground = async () => {
      assert.equal(page.url(), inboxUrl);
      assert.ok(await original.evaluate((el) => el.isConnected && !!el.getClientRects().length));
      assert.equal(await page.locator(".tasks-page").count(), 0);
    };
    await inbox.locator(".inbox-tabs button").nth(1).click();
    const tabCount = inbox.locator('.inbox-tabs [aria-pressed="true"] .inbox-count');
    await tabCount.waitFor();
    assert.equal(await background(tabCount), badge);
    await inbox.getByRole("button", { name: "All", exact: true }).click();
    const comment = inbox.getByRole("listitem").filter({ hasText: "APP-7" });
    await comment.getByText("New comments: 3").waitFor();
    await comment.getByText("team/atlas !7", { exact: true }).waitFor();
    const status = inbox.getByRole("listitem").filter({ hasText: "Slow report" });
    await status.getByText("To do → In review", { exact: true }).waitFor();
    await shot("inbox");
    const jiraSource = inbox.getByRole("button", { name: "Jira", exact: true });
    await jiraSource.click();
    await comment.waitFor({ state: "detached" });
    await jiraSource.click();
    await comment.click();
    await page.getByRole("button", {name: "Open merge request", exact: true}).click();
    await page.getByRole("dialog").getByRole("heading", { name: "APP-7 Paginate results" }).last().waitFor();
    assert.deepEqual(changes, [["read", "a"]]);
    await sameBackground();
    await shot("gitlab-overlay");
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "detached" });
    await sameBackground();
    await status.click();
    await page.getByRole("button", {name: "Open in Jira", exact: true}).click();
    await page.getByRole("dialog").getByText("Report details").waitFor();
    await sameBackground();
    await shot("jira-overlay");
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "detached" });
    const remote = { ...event, id: "c", service: "GitHub", accountId: "hub", spaceId: "home", projectId: "", item: "#18",
      kind: "service.review", title: "Check changes", url: "https://github.com/team/atlas/pull/18", createdAt: new Date().toISOString() };
    demoActivity(preview, [remote], 0, false);
    const requested = page.waitForRequest("**/api/hosted/inbox/detail");
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("soviff:service-event", { detail: "c" })));
    const detail = (await requested).postDataJSON();
    assert.equal(detail.account.siteId, "hub");
    assert.equal(detail.spaceId, "home");
    await page.locator(".review-detail").getByRole("heading", { name: /Check changes/ }).waitFor();
    await sameBackground();
    await shot("github-overlay");
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "detached" });
    assert.deepEqual(changes, [["read", "a"], ["read", "b"], ["read", "c"]]);
    await page.route("**/api/hosted/inbox/issue/discussion", (r) => r.fulfill({ json: { reactions: [], comments: [] } }));
    for (const [service, accountId, spaceId, url] of [
      ["GitHub", "hub", "home", "https://github.com/team/atlas/issues/20"],
      ["GitLab", "lab", "default", "https://gitlab.example.test/team/atlas/-/issues/20"],
    ]) {
      const ticket = { ...remote, service, accountId, spaceId, item: "#20", title: service + " issue", id: service, url };
      demoActivity(preview, [ticket], 0, false);
      await page.route("**/api/hosted/inbox/issue", (r) => {
        const request = r.request().postDataJSON();
        assert.deepEqual([request.provider, request.spaceId, request.account.siteId, request.offset], [service, spaceId, accountId, 20]);
        return r.fulfill({ json: {
          provider: service, repo: ticket.context, kind: "Issue", number: 20, id: "#20", title: ticket.title, url,
          state: "open", projectId: "", labels: [], assignees: [], body: "Ticket description",
        } });
      }, { times: 1 });
      await page.evaluate((id) => window.dispatchEvent(new CustomEvent("soviff:service-event", { detail: id })), service);
      await page.locator(".issue-detail").getByText("Ticket description").waitFor();
      assert.equal(await page.getByRole("dialog").count(), 0);
      assert.match(page.url(), new RegExp("screen=issue&source=" + service + ".*space=" + spaceId));
      await shot(service.toLowerCase() + "-issue");
      await page.keyboard.press("Escape");
      await page.locator(".issue-detail").waitFor({ state: "detached" });
      assert.equal(page.url(), inboxUrl);
      await inbox.waitFor();
    }
    await page.goto(origin);
    await chat.waitFor();
    await inboxButton.click();
    await inbox.waitFor();
    await inboxButton.click();
    await chat.waitFor();
    await page.locator(".ws-space-switcher").filter({ hasText: "My space" }).waitFor();
    assert.equal(page.url(), origin);
    await page.locator('[data-task-source="gitlab"]').click();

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

    await page.goto(preview.url + "/#screen=settings&sec=notifications");
    const alerts = page.getByRole("switch", { name: "Jira, GitLab and GitHub inbox events", exact: true });
    await alerts.waitFor();
    assert.equal(await alerts.getAttribute("aria-checked"), "true");
    await Promise.all([page.waitForResponse("**/api/settings/set"), alerts.click()]);
    await page.reload();
    await alerts.waitFor();
    assert.equal(await alerts.getAttribute("aria-checked"), "false");
    const preferences = await (await post("settings/get", {})).json();
    assert.equal(preferences.notifyServices, false);
    assert.equal(preferences.notificationsEnabled, true);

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
