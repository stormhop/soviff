const assert = require("node:assert/strict");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { connectSpaces } = require("./lib/task-navigation.cjs");

async function run() {
  const preview = await startTempPreview("soviff-jira-", process.env, { fixture: "demo" });
  let browser;
  try {
    browser = await (process.env.WEBKIT ? webkit : chromium).launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(8000);
    const project = { id: "atlas", key: "ATL", name: "Atlas" };
    const issue = {
      key: "ATL-42", id: "42", project, siteId: "test", title: "Paginate search results",
      url: "https://jira.example.test/browse/ATL-42", labels: ["search"],
      issueType: { id: "task", name: "Task" },
      status: { id: "active", name: "In progress", categoryKey: "indeterminate" },
      createdAt: "2026-12-01", updatedAt: "2026-12-01",
    };
    const linked = (number, title, status, parent, type = { id: "sub", name: "Sub-task", subtask: true }) => ({
      ...issue, key: "ATL-" + number, id: String(number), title, url: "https://jira.example.test/browse/ATL-" + number, labels: [],
      issueType: type, status: { id: status, name: status, categoryKey: status === "Done" ? "done" : "indeterminate" }, parent: parent && { key: parent, title: "" },
    });
    const subtasks = [
      linked(44, "Validate the cursor", "Code review", "ATL-42"),
      linked(45, "Write API docs", "Done", "ATL-42"),
      linked(47, "Cover empty pages", "Done", "ATL-46"),
    ];
    const listed = [issue, subtasks[0], linked(46, "Show result counts", "In progress", "", issue.issueType)];
    const comments = [];
    await connectSpaces(preview.url, { Jira: "test" });
    await page.route("**/api/integrations/jira/status", (route) => route.fulfill({
      json: { connected: true, sites: [{ id: "test", displayName: "Jira", siteUrl: "https://jira.example.test" }] },
    }));
    await page.route("**/api/workspaces/list", async (route) => {
      const response = await route.fetch();
      const workspaces = await response.json();
      const workspace = workspaces.find((item) => item.id === "pagination");
      if (workspace) {
        workspace.linkedItems = [{ identifier: issue.key, url: issue.url }];
        workspace.status = "working";
      }
      await route.fulfill({ json: workspaces });
    });
    await page.route("**/api/jira/**", (route) => {
      const method = route.request().url().split("/api/jira/")[1];
      if (method === "comment/add") {
        comments.push({ id: "reply", body: route.request().postDataJSON().jira.body, user: { displayName: "Storm" }, createdAt: issue.updatedAt });
        return route.fulfill({ json: { ok: true } });
      }
      const query = method === "issues" ? JSON.stringify(route.request().postDataJSON()) : "";
      if (query.includes("parent in (")) return route.fulfill({ json: { issues: subtasks, next: {} } });
      if (query.includes("nothing-nested")) return route.fulfill({ json: [subtasks[0]] });
      const responses = {
        projects: [project], issues: listed, issue, comments, worklogs: { worklogs: [], hoursPerDay: 8 },
        users: Array.from({ length: 15 }, (_, i) => ({ accountId: "user-" + i, displayName: "User " + i })),
        transitions: [{
          id: "review", name: "Send for review", to: { id: "review", name: "Review" },
          fields: Array.from({ length: 8 }, (_, i) => ({
            key: "approval_" + i, name: "Reviewer " + i, required: true, schema: { type: "user" },
          })),
        }],
        "edit-fields": {
          summary: { name: "Summary", schema: { type: "string" }, current: issue.title },
          description: { name: "Description", multiline: true, schema: { type: "string" }, current: "Description".repeat(200) },
          assignee: { name: "Assignee", schema: { type: "user" }, current: { accountId: "user-1", displayName: "Long".repeat(60) } },
          customfield_1: { name: "Assignee", schema: { type: "user" } },
          customfield_2: {
            name: "Approvers", schema: { type: "array", items: "user" },
            current: [{ accountId: "user-2", displayName: "Long".repeat(60) }],
          },
          organizations: { name: "Organizations", schema: { type: "array", items: "organization" } },
          ...Object.fromEntries(Array.from({ length: 18 }, (_, i) => [
            "field_" + i, { name: "Project " + i, schema: { type: "string" }, current: "Name".repeat(80) },
          ])),
        },
      };
      return route.fulfill({ json: responses[method] ?? [] });
    });
    await page.request.post(preview.url + "/api/settings/set", { data: { patch: { uiLanguage: "ru" } } });
    await page.goto(preview.url + "/#screen=tasks");
    const search = page.getByLabel("Поиск задач Jira");
    await search.waitFor();
    await page.evaluate(() => document.fonts.ready);
    for (const width of [1440, 940, 690]) {
      await page.setViewportSize({ width, height: 900 });
      const fits = await search.evaluate((input) => {
        const context = document.createElement("canvas").getContext("2d");
        const style = getComputedStyle(input);
        context.font = style.font;
        const available = input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        const keys = input.parentElement.querySelector("kbd:last-child");
        return context.measureText(input.placeholder).width <= available &&
          (!keys?.clientWidth || keys.getBoundingClientRect().left >= input.getBoundingClientRect().right - parseFloat(style.paddingRight));
      });
      assert.ok(fits, "Jira placeholder at " + width);
    }
    await search.fill("jql: project = ATL");
    await page.getByRole("button", { name: "Очистить поиск", exact: true }).click();
    assert.equal(await search.inputValue(), "");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.request.post(preview.url + "/api/settings/set", { data: { patch: { uiLanguage: "en" } } });
    await page.reload();
    await page.getByText("Board", { exact: true }).click();
    const card = page.locator(".jira-card").filter({ hasText: issue.key });
    await card.waitFor();
    await card.focus();
    await page.keyboard.press("Enter");
    const panel = page.getByRole("complementary", { name: "Jira issue" });
    await panel.getByRole("radio", { name: /^Comments/ }).click();
    await panel.getByLabel("Comment", { exact: true }).fill("Ready for review");
    await panel.getByRole("button", { name: "Comment", exact: true }).click();
    await panel.getByText("Ready for review", { exact: true }).waitFor();
    await page.keyboard.press("Escape");
    await panel.waitFor({ state: "detached" });
    assert.equal(await card.evaluate((element) => element === document.activeElement), true);
    await page.getByText("List", { exact: true }).click();
    const row = page.getByRole("button").filter({ has: page.getByRole("heading", { name: issue.title }) }).first();
    await row.getByRole("img", { name: "Working", exact: true }).waitFor();
    const rows = () => page.locator("[data-issue-key]").evaluateAll((items) => items.map((item) => item.dataset.issueKey + ":" + item.dataset.depth));
    const until = async (expected) => {
      await page.waitForFunction((want) => [...document.querySelectorAll("[data-issue-key]")].map((item) => item.dataset.issueKey + ":" + item.dataset.depth).join() === want, expected.join());
      assert.deepEqual(await rows(), expected);
    };
    await until(["ATL-42:0", "ATL-44:1", "ATL-45:1", "ATL-46:0"]);
    await page.getByRole("button", { name: "Show subtasks of ATL-46", exact: true }).click();
    await until(["ATL-42:0", "ATL-44:1", "ATL-45:1", "ATL-46:0", "ATL-47:1"]);
    for (const [name, width] of [["wide", 1440], ["narrow", 760]]) {
      await page.setViewportSize({ width, height: 900 });
      if (process.env.REVIEW_SCREENSHOTS) {
        await require("node:fs/promises").mkdir(process.env.REVIEW_SCREENSHOTS, { recursive: true });
        await page.screenshot({ path: require("node:path").join(process.env.REVIEW_SCREENSHOTS, "jira-tree-" + name + ".png"), animations: "disabled" });
      }
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole("button", { name: "Hide subtasks of ATL-42", exact: true }).press("Enter");
    await until(["ATL-42:0", "ATL-46:0", "ATL-47:1"]);
    assert.equal(await panel.count(), 0, "expanding must not open the issue");
    await page.getByLabel("Search Jira issues").fill("nothing-nested");
    await until(["ATL-44:0"]);
    assert.equal(await page.locator("[data-issue-key] button[aria-expanded][aria-label*='subtasks']").count(), 0);
    await page.getByLabel("Search Jira issues").fill("");
    await until(["ATL-42:0", "ATL-46:0", "ATL-47:1"]);
    await row.click();
    const assertGutter = async (container) => {
      const geometry = await container.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        const controls = [...el.querySelectorAll("input, textarea, button")].filter((control) => control.clientWidth);
        return {
          scrolls: el.scrollHeight > el.clientHeight,
          overflow: el.scrollWidth - el.clientWidth,
          right: Math.min(...controls.map((control) => rect.right - control.getBoundingClientRect().right)),
          count: controls.length,
        };
      });
      assert.ok(geometry.scrolls && geometry.count > 0 && geometry.overflow <= 1 && geometry.right >= 16, JSON.stringify(geometry));
    };
    await page.getByRole("button", { name: /Change status: In progress/ }).click();
    await page.getByRole("menuitem", { name: /Send for review/ }).click();
    const transition = page.getByRole("combobox", { name: "Reviewer 0", exact: true });
    await transition.waitFor();
    await assertGutter(page.getByRole("dialog", { name: "ATL-42 · Review" }));
    await page.keyboard.press("Escape");
    await panel.getByRole("button", { name: "Open ATL-42", exact: true }).click();
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    const fieldsDialog = page.getByRole("dialog", { name: "ATL-42 · Edit all fields" });
    const fieldGrid = fieldsDialog.locator(".jira-field-list");
    const organizations = fieldsDialog.getByLabel("Organizations", { exact: true });
    const save = fieldsDialog.getByRole("button", { name: /Save changes/ });
    assert.equal(await organizations.inputValue(), "");
    assert.equal(await organizations.getAttribute("aria-invalid"), "false");
    await organizations.fill("{");
    await fieldsDialog.getByText("Invalid JSON", { exact: true }).waitFor();
    assert.ok(await save.isDisabled());
    await organizations.fill("[]");
    assert.ok(await save.isEnabled());
    await organizations.clear();
    assert.ok(await save.isDisabled());
    await fieldsDialog.getByRole("combobox", { name: "Assignee · assignee", exact: true }).waitFor();
    await fieldsDialog.getByRole("combobox", { name: "Assignee · customfield_1", exact: true }).waitFor();
    await page.evaluate(() => document.fonts.ready);
    const summary = fieldsDialog.getByLabel("Summary", { exact: true });
    await summary.fill("Draft title");
    for (const width of [1440, 940, 620]) {
      await page.setViewportSize({ width, height: 620 });
      await fieldGrid.evaluate((el) => { el.scrollTop = el.scrollHeight; });
      await assertGutter(fieldGrid);
      await fieldGrid.evaluate((el) => { el.scrollTop = 0; });
      await assertGutter(fieldGrid);
    }
    assert.equal(await summary.inputValue(), "Draft title");
    const find = fieldsDialog.getByRole("textbox", { name: "Find a field" });
    await find.fill("field_14");
    await fieldsDialog.getByLabel("Project 14", { exact: true }).fill("Changed");
    await find.clear();
    assert.equal(await fieldsDialog.getByLabel("Project 14", { exact: true }).inputValue(), "Changed");
    await page.keyboard.press("Escape");
    await fieldsDialog.waitFor({ state: "hidden" });
    for (const width of [1440, 900, 640]) {
      await page.setViewportSize({ width, height: 820 });
      const overflow = await page.locator(".jira-full").evaluate((element) => element.scrollWidth - element.clientWidth);
      assert.ok(overflow <= 1, "issue page overflow at " + width);
    }
    await page.getByRole("button", { name: "List", exact: true }).click();
    await row.waitFor();
    console.log("Jira board without boards, list, preview, comments and fields passed");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
