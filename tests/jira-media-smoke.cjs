const assert = require("node:assert/strict");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { connectSpaces } = require("./lib/task-navigation.cjs");

async function run() {
  const preview = await startTempPreview("soviff-jira-media-", process.env, { fixture: "demo" });
  let browser;
  try {
    browser = await (process.env.WEBKIT ? webkit : chromium).launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: "en-US" });
    page.setDefaultTimeout(8000);
    page.on("pageerror", (error) => console.error("pageerror", error.stack));
    const errors = [];
    const updates = [];
    const calls = [];
    const imageRequests = [];
    let allowDiagram = false;
    let allowComment = false;
    const project = { id: "1", key: "APP", name: "App", siteId: "site-test", siteName: "Local Jira" };
    const attachments = [
      { id: "7", filename: "diagram.png", mimeType: "application/octet-stream", size: 33 },
      { id: "8", filename: "comment.png", mimeType: "image/png", size: 34 },
    ];
    const issue = {
      id: "101",
      key: "APP-1",
      siteId: "site-test",
      siteName: "Local Jira",
      title: "Verify editable fields and images",
      description: "Description\n\n![Jira attachment](jira-attachment:diagram.png)",
      url: "http://jira.example.test/browse/APP-1",
      project,
      issueType: { id: "1", name: "Task" },
      status: { id: "1", name: "To do", categoryKey: "new", categoryName: "New" },
      labels: ["existing"],
      assignee: { accountId: "user-1", displayName: "Alex Morgan" },
      reporter: { accountId: "user-2", displayName: "Sam Rivera" },
      priority: { id: "2", name: "Medium" },
      components: ["API", "UI"],
      fixVersions: ["18.0"],
      createdAt: "2026-12-01T10:00:00Z",
      updatedAt: "2026-12-02T10:00:00Z",
      attachments,
    };
    const comments = [
      {
        id: "comment-1",
        body: "Please review this screenshot. ![Jira attachment](jira-attachment:comment.png)",
        createdAt: "2026-12-02T12:00:00Z",
        updatedAt: "2026-12-02T12:00:00Z",
        user: { accountId: "user-2", displayName: "Sam Rivera", avatarUrl: "" },
      },
    ];
    const fields = {
      summary: {
        name: "Summary",
        required: true,
        schema: { type: "string" },
        operations: ["set"],
        editable: true,
        current: issue.title,
      },
      description: {
        name: "Description",
        required: false,
        schema: { type: "string" },
        operations: ["set"],
        editable: true,
        multiline: true,
        current: "Description\n\n!diagram.png!",
      },
      components: {
        name: "Components",
        required: false,
        schema: { type: "array", items: "component" },
        operations: ["add", "remove"],
        editable: true,
        current: [
          { id: "1", name: "API" },
          { id: "2", name: "UI" },
        ],
        allowedValues: [
          { id: "1", name: "API" },
          { id: "2", name: "UI" },
          { id: "3", name: "Workflow" },
        ],
      },
      keywords: {
        name: "Keywords",
        schema: { type: "array", items: "string" },
        operations: ["add"],
        current: ["preserved"],
        editable: true,
      },
      labels: {
        name: "Labels",
        required: false,
        schema: { type: "array", items: "string" },
        operations: ["add"],
        editable: true,
        current: ["keep", "legacy"],
        allowedValues: [{ value: "keep" }, { value: "legacy" }, { value: "new" }],
      },
      locked: {
        name: "Unsupported field",
        required: false,
        schema: { type: "array", items: "nested" },
        operations: ["add"],
        editable: false,
        readOnlyReason: "unsupported",
        current: [{ name: "Managed by Jira" }],
      },
    };
    page.on("pageerror", (error) => errors.push(String(error)));
    page.on("request", (request) => {
      if (/^https?:/.test(request.url()) && !request.url().startsWith(preview.url))
        errors.push("external " + request.url());
    });
    await page.addInitScript(() => localStorage.setItem("soviff.jira.view-mode.v1", "list"));
    await page.request.post(preview.url + "/api/settings/set", { data: { patch: { uiLanguage: "en" } } });
    await connectSpaces(preview.url, { Jira: "site-test" });
    await page.route("**/api/integrations/jira/status", (route) =>
      route.fulfill({
        json: {
          connected: true,
          sites: [
            {
              id: "site-test",
              siteUrl: "https://jira.example.test",
              displayName: "Local Jira",
              email: "alex@example.test",
              authType: "server",
            },
          ],
        },
      }),
    );
    await page.route("**/api/jira/**", async (route) => {
      if (route.request().method() !== "POST") return route.fulfill({ status: 405 });
      const endpoint = new URL(route.request().url()).pathname.split("/api/jira/")[1];
      const payload = route.request().postDataJSON().jira || {};
      calls.push({ endpoint, payload });
      if (endpoint === "worklogs") return route.fulfill({ json: { worklogs: [], hoursPerDay: 8 } });
      if (endpoint === "projects") return route.fulfill({ json: [project] });
      if (endpoint === "filters") return route.fulfill({ json: [] });
      if (endpoint === "issues") return route.fulfill({ json: { issues: [issue], next: {} } });
      if (endpoint === "issue") return route.fulfill({ json: issue });
      if (endpoint === "comments") return route.fulfill({ json: comments });
      if (endpoint === "transitions") return route.fulfill({ json: [] });
      if (endpoint === "myself") return route.fulfill({ json: { accountId: "user-1", displayName: "Alex Morgan" } });
      if (endpoint === "edit-fields") return route.fulfill({ json: fields });
      if (endpoint === "update") {
        updates.push(payload.update);
        return route.fulfill({ json: { ok: true } });
      }
      return route.fulfill({ json: [] });
    });
    await page.route("**/api/jira/attachment**", async (route) => {
      const url = new URL(route.request().url());
      const siteId = url.searchParams.get("siteId");
      const key = url.searchParams.get("key");
      const id = url.searchParams.get("id");
      imageRequests.push({ siteId, key, id });
      if (siteId !== "site-test" || key !== "APP-1" || !["7", "8"].includes(id)) {
        return route.fulfill({ status: 404, body: "Not Found" });
      }
      if ((id === "7" && !allowDiagram) || (id === "8" && !allowComment)) {
        return route.fulfill({ status: 404, body: "Not Found" });
      }
      return route.fulfill({
        status: 200,
        contentType: "image/png",
        body: Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
          "base64",
        ),
        headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
      });
    });
    await page.goto(preview.url + "/#screen=tasks&source=Jira");
    const row = page.getByRole("button").filter({ hasText: issue.key }).first();
    try {
      await row.waitFor();
    } catch (error) {
      console.error(await page.locator("body").innerText(), calls);
      throw error;
    }
    await row.click();
    const panel = page.getByRole("complementary", { name: "Jira issue" });
    await panel.getByRole("heading", { name: issue.title }).waitFor();
    await panel.getByRole("heading", { name: "Description", exact: true }).waitFor();
    const description = panel.locator(".jira-section").filter({ hasText: "Description" }).first();
    const retry = description.getByRole("button", { name: "Retry attachment", exact: true });
    await retry.waitFor();
    allowDiagram = true;
    await retry.click();
    await description.locator("img").waitFor();
    await panel.getByRole("button", { name: "Open attachment diagram.png", exact: true }).click();
    const imageDialog = page.getByRole("dialog").filter({ hasText: "diagram.png" }).last();
    await imageDialog.waitFor();
    await imageDialog.locator("img").waitFor();
    assert.ok(await imageDialog.locator("img").evaluate((image) => image.complete && image.naturalWidth > 0));
    await page.keyboard.press("Escape");
    await panel.getByRole("radio", { name: /^Comments/ }).click();
    const comment = panel.locator(".jira-comment").first();
    await comment.getByRole("button", { name: "Retry attachment", exact: true }).waitFor();
    allowComment = true;
    await comment.getByRole("button", { name: "Retry attachment", exact: true }).click();
    await comment.locator(".task-image:not([data-loading]) img").waitFor();
    assert.ok(await comment.locator("img").evaluate((image) => image.complete && image.naturalWidth > 0));
    await panel.getByRole("button", { name: "Edit Jira fields", exact: true }).click();
    const dialog = page.getByRole("dialog").filter({ hasText: "APP-1" }).last();
    await dialog.getByLabel("Summary", { exact: true }).fill("Changed summary");
    const components = dialog.getByRole("combobox", { name: "Components", exact: true });
    await dialog.getByRole("button", { name: "API ×", exact: true }).click();
    await components.click();
    await page.getByRole("option", { name: "Workflow", exact: true }).click();
    const labels = dialog.getByRole("combobox", { name: "Labels", exact: true });
    assert.equal(await dialog.getByRole("button", { name: "legacy ×", exact: true }).count(), 0);
    await labels.click();
    await page.getByRole("option", { name: "new", exact: true }).click();
    await dialog.getByRole("button", { name: "new ×", exact: true }).click();
    await labels.click();
    await page.getByRole("option", { name: "new", exact: true }).click();
    const keywords = dialog.getByLabel("Keywords", { exact: true });
    await keywords.pressSequentially("exact, final");
    assert.equal(await keywords.inputValue(), "exact, final");
    await dialog.getByRole("button", { name: /Save changes/ }).click();
    await dialog.waitFor({ state: "hidden" });
    assert.equal(updates.length, 1);
    assert.deepEqual(updates[0], {
      fields: { summary: "Changed summary" },
      fieldOperations: {
        components: { add: [{ id: "3" }], remove: [{ id: "1", name: "API" }] },
        labels: { add: ["new"], remove: [] },
        keywords: { add: ["exact", "final"], remove: [] },
      },
    });
    assert.ok(imageRequests.length >= 5);
    assert.ok(imageRequests.every((request) => request.siteId === "site-test" && request.key === "APP-1"));
    assert.deepEqual(errors, []);
    console.log("Jira panel edit, collection operations, inline images, attachments and retry passed");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
