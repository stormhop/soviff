const assert = require("node:assert/strict");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { connectSpaces } = require("./lib/task-navigation.cjs");

async function run() {
  const preview = await startTempPreview("soviff-new-issue-", process.env, { fixture: "demo" });
  let browser;
  try {
    browser = await (process.env.WEBKIT ? webkit : chromium).launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const shot = (name) => process.env.SHOTS && page.screenshot({ path: process.env.SHOTS + "/" + name + ".png", animations: "disabled" });
    const save = (patch) => page.request.post(preview.url + "/api/settings/set", { data: { patch } });
    await connectSpaces(preview.url, { GitHub: "hub", GitLab: "lab" });
    await save({ uiLanguage: "ru", themeMode: "light", onboarding: { done: true } });
    let provider = "GitHub";
    let fail = false;
    let formFails = false;
    const created = [];
    const forms = {
      GitHub: {
        blank: false, maintainer: true, triage: true, securityUrl: "https://github.com/team/app/security/advisories/new",
        links: [{ name: "Question / discussion", url: "https://example.test/chat", about: "Ask before opening an issue." }],
        invalid: ["broken.yml"],
        templates: [
          {
            file: "bug.yml", name: "Bug report", description: "Something is broken or behaving unexpectedly.", title: "[Bug]: ", labels: ["bug"], assignees: [],
            fields: [
              { type: "markdown", id: "intro", value: "Thanks for the **report**." },
              { type: "input", id: "version", label: "Version", placeholder: "0.1.4", required: true },
              { type: "textarea", id: "steps", label: "Steps to reproduce", description: "Number the steps.", required: true },
              { type: "dropdown", id: "system", label: "System", options: [{ label: "macOS" }, { label: "Windows" }] },
              { type: "checkboxes", id: "checks", label: "Pre-flight checks", options: [{ label: "I searched [existing issues](https://example.test)", required: true }] },
            ],
          },
          { file: "feature.md", name: "Feature request", description: "Suggest an improvement.", labels: ["idea"], body: "## Goal\n" },
        ],
      },
      GitLab: { blank: true, triage: true, links: [], templates: [] },
    };
    await page.route("**/api/integrations/accounts", (route) => route.fulfill({ json: { accounts: [
      { id: "hub", provider: "GitHub", host: "github.com", login: "bob" },
      { id: "lab", provider: "GitLab", host: "gitlab.example.test", login: "alice" },
    ] } }));
    await page.route("**/api/hosted/source", (route) => route.fulfill({ json: provider }));
    await page.route("**/api/hosted/inbox**", (route) => {
      const op = route.request().url().split("/api/hosted/inbox")[1];
      const data = route.request().postDataJSON();
      if (op === "/issue/form") return formFails ? route.fulfill({ status: 500, json: { error: data.provider + " (host): 503 Service Unavailable" } }) : route.fulfill({ json: forms[data.provider] });
      if (op === "/issue/create") {
        if (fail) return route.fulfill({ status: 400, json: { error: "GitHub (github.com): 422 Unprocessable Entity. Validation Failed; assignees invalid" } });
        created.push(data);
        return route.fulfill({ json: { url: "https://example.test/issues/7", number: 7 } });
      }
      if (op === "/labels") return route.fulfill({ json: { labels: [{ name: "bug", color: "d73a4a" }, { name: "ui", color: "277ad4" }], hasMore: false } });
      if (op === "/users") return route.fulfill({ json: { host: "github.com", users: [{ username: "anna", name: "Anna Reed" }, { username: "max", name: "Max Hill" }] } });
      if (op === "/options") return route.fulfill({ json: [{ id: 501, number: 4, name: "0.2" }] });
      return route.fulfill({ json: [] });
    });
    const dialog = page.getByRole("dialog", { name: /^New issue/ });
    const button = (name, root = dialog) => root.getByRole("button", { name, exact: true });
    const openNew = async () => {
      await page.locator(".gl-toolbar").getByRole("button", { name: "New issue", exact: true }).click();
      await dialog.waitFor();
    };
    await page.goto(preview.url + "/#screen=tasks&source=GitHub&view=issues");
    await page.locator(".section-header").getByRole("heading", { name: "GitHub" }).waitFor();
    assert.equal(await page.locator(".section-header").getByText("github.com").count(), 0, "the account panel is gone");

    await openNew();
    await dialog.getByRole("button", { name: /^Bug report/ }).waitFor();
    assert.deepEqual(
      (await dialog.getByRole("list", { name: "Issue templates" }).getByRole("button").allInnerTexts()).map((text) => text.split("\n")[0]),
      ["Bug report", "Feature request", "Blank issue", "Report a security vulnerability", "Question / discussion"],
    );
    await dialog.getByText("Maintainers only").waitFor();
    await dialog.getByText("Could not read: broken.yml").waitFor();
    await shot("templates-light");
    await dialog.getByRole("button", { name: /^Bug report/ }).click();
    const title = dialog.getByRole("textbox", { name: "Title" });
    assert.equal(await title.inputValue(), "[Bug]: ");
    await title.fill("[Bug]: Chat closes");
    await button("Create issue").click();
    await dialog.getByText("Fill in the required fields").waitFor();
    assert.equal(await dialog.getByText("This field is required").count(), 3);
    assert.equal(created.length, 0);
    await shot("required-light");
    await dialog.getByRole("textbox", { name: "Version" }).fill("0.1.4");
    await dialog.getByRole("textbox", { name: "Steps to reproduce" }).fill("1. Open a chat");
    await dialog.getByRole("combobox", { name: "System" }).click();
    await page.getByRole("option", { name: "Windows", exact: true }).click();
    await dialog.getByRole("checkbox", { name: /^I searched/ }).click();
    await dialog.getByRole("button", { name: "Assignees: None" }).click();
    await page.getByRole("checkbox", { name: "Anna Reed" }).click();
    await page.keyboard.press("Escape");
    await dialog.getByRole("button", { name: "Labels: bug" }).click();
    await page.getByRole("checkbox", { name: "ui", exact: true }).click();
    await shot("labels-light");
    await page.keyboard.press("Escape");
    await dialog.getByRole("button", { name: "Milestone: None" }).click();
    await page.getByRole("option", { name: "0.2" }).click();
    await save({ themeMode: "dark" });
    await page.waitForFunction(() => document.documentElement.classList.contains("dark"));
    await shot("form-dark");
    fail = true;
    await button("Create issue").click();
    await dialog.getByText(/Validation Failed; assignees invalid/).waitFor();
    assert.equal(await title.inputValue(), "[Bug]: Chat closes");
    await shot("error-dark");
    await button("Cancel").click();
    await dialog.waitFor({ state: "detached" });
    await openNew();
    assert.equal(await title.inputValue(), "[Bug]: Chat closes", "the draft survives closing");
    await button("Templates").click();
    await dialog.getByRole("button", { name: /^Feature request/ }).click();
    assert.equal(await dialog.getByRole("textbox", { name: "Description" }).inputValue(), "## Goal\n");
    await button("Templates").click();
    await dialog.getByRole("button", { name: /^Bug report/ }).click();
    assert.equal(await dialog.getByRole("textbox", { name: "Version" }).inputValue(), "0.1.4", "each template keeps its draft");
    fail = false;
    await button("Create issue").click();
    await dialog.waitFor({ state: "detached" });
    await page.getByText("Issue #7 created").waitFor();
    assert.deepEqual(created[0].newIssue, {
      title: "[Bug]: Chat closes",
      body: "### Version\n\n0.1.4\n\n### Steps to reproduce\n\n1. Open a chat\n\n### System\n\nWindows\n\n### Pre-flight checks\n\n- [x] I searched [existing issues](https://example.test)",
      labels: ["bug", "ui"], assignees: ["anna"], milestone: 4,
    });
    assert.equal(created[0].account.siteId, "hub");
    await openNew();
    await dialog.getByRole("button", { name: /^Bug report/ }).waitFor();
    await page.setViewportSize({ width: 700, height: 700 });
    await dialog.getByRole("button", { name: /^Bug report/ }).click();
    assert.ok(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth + 1));
    await shot("form-narrow-dark");
    await button("Cancel").click();
    await page.setViewportSize({ width: 1280, height: 900 });

    provider = "GitLab";
    formFails = true;
    await page.goto(preview.url + "/#screen=tasks&source=GitLab&view=issues");
    await page.reload();
    await openNew();
    await dialog.getByRole("alert").getByText(/GitLab is temporarily unavailable/).waitFor();
    formFails = false;
    await button("Retry").click();
    await title.fill("Plain issue");
    assert.equal(await button("Templates").count(), 0);
    await dialog.getByRole("textbox", { name: "Description" }).fill("Details with **bold**");
    await button("Preview").click();
    await dialog.locator("strong", { hasText: "bold" }).waitFor();
    await button("Write").click();
    await dialog.getByRole("button", { name: "Milestone: None" }).click();
    await page.getByRole("option", { name: "0.2" }).click();
    await shot("blank-dark");
    await button("Create issue").click();
    await dialog.waitFor({ state: "detached" });
    assert.deepEqual(created[1].newIssue, { title: "Plain issue", body: "Details with **bold**", labels: [], assignees: [], milestone: 501 });
    assert.deepEqual(errors, []);
    console.log("Issue templates, required fields, draft recovery and plain issues passed");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
