const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { connectSpaces } = require("./lib/task-navigation.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-issue-editor-", process.env, { fixture: "jira" });
  let page, browser;
  const shot = async (label) => {
    if (!process.env.SMOKE_SHOTS || !page) return;
    await fs.mkdir(process.env.SMOKE_SHOTS, { recursive: true });
    await page.mouse.move(2, 2);
    await page.screenshot({
      path: path.join(process.env.SMOKE_SHOTS, "jira-edit-" + label + ".png"),
      animations: "disabled",
    });
  };
  try {
    browser = await (process.env.WEBKIT ? webkit : chromium).launch(
      process.env.WEBKIT ? {} : { ignoreDefaultArgs: ["--hide-scrollbars"] },
    );
    page = await browser.newPage({ viewport: { width: 1480, height: 940 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(7500);
    const call = async (method, body = {}) => {
      const response = await page.request.post(preview.url + "/api/" + method, { data: body });
      assert.ok(response.ok(), method);
      return response.json();
    };
    const site = (await call("integrations/jira/status")).sites[0];
    const jira = { siteId: site.id, key: "APP-4120" };
    const read = () => call("jira/issue", { jira });
    const settings = (patch) => call("settings/set", { patch });
    const errors = [],
      writes = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("request", (r) => {
      if (r.url().endsWith("/api/jira/update")) writes.push(r.postDataJSON().jira.update);
    });
    await settings({ themeMode: "dark", darkTheme: "github-dimmed", uiLanguage: "en" });
    await connectSpaces(preview.url, { Jira: site.id, GitLab: "office", GitHub: "hub" });
    await page.route("**/api/integrations/accounts", (route) =>
      route.fulfill({
        json: {
          accounts: [
            { id: "office", provider: "GitLab", host: "gitlab.example.test", login: "alex" },
            { id: "hub", provider: "GitHub", host: "github.com", login: "alex" },
          ],
        },
      }),
    );
    await page.goto(preview.url + "/#screen=tasks&source=Jira");
    await page.getByRole("button", { name: "Atlas Kanban", exact: true }).click();
    const card = page.locator('.jira-card[data-issue="APP-4120"]');
    await card.click();
    const panel = page.locator(".jira-panel");
    const button = (name, root = page) => root.getByRole("button", { name, exact: true });
    const editor = page.locator(".jira-inline-description textarea");
    const checkIcons = async (container) => {
      const positions = await container
        .locator(
          'button[aria-label^="Find merge requests"] svg, button[aria-label^="Find pull requests"] svg, button[aria-label="Open in Jira"] svg',
        )
        .evaluateAll((icons) =>
          icons.map((icon) => {
            const box = icon.getBoundingClientRect();
            return box.top + box.height / 2;
          }),
        );
      assert.equal(positions.length, 3);
      assert.ok(Math.max(...positions) - Math.min(...positions) <= 0.5, String(positions));
    };
    await checkIcons(panel);
    const original = (await read()).description;
    const goal = panel.locator(".jira-description h3").first();
    await goal.dblclick();
    assert.match(await editor.inputValue(), /^h3\. Goal:/);
    await editor.fill("Not saved");
    await editor.press("Escape");
    await goal.waitFor();
    assert.equal(writes.length, 0);
    await goal.dblclick();
    await editor.fill("Updated summary");
    await editor.selectText();
    await button("Bold", panel).click();
    assert.equal(await editor.inputValue(), "*Updated summary*");
    await button("Preview", panel).click();
    await panel.locator(".jira-description-preview strong").filter({ hasText: "Updated summary" }).waitFor();
    await shot("panel-preview");
    await button("Write", panel).click();
    await fetch(site.siteUrl + "/fail?next=1");
    await button("Save", panel).click();
    await panel.locator(".jira-inline-description [role=alert]").waitFor();
    assert.equal(await editor.inputValue(), "*Updated summary*");
    assert.equal((await read()).description, original);
    await editor.press("ControlOrMeta+Enter");
    await panel.locator(".jira-description strong").filter({ hasText: "Updated summary" }).waitFor();
    assert.equal((await read()).description, "**Updated summary**");
    assert.deepEqual(writes.at(-1).fields, { description: "*Updated summary*" });
    await button("Open APP-4120", panel).click();
    const full = page.locator(".jira-page-body");
    await checkIcons(full);
    await full.locator(".jira-description strong").dblclick();
    assert.equal(await editor.inputValue(), "*Updated summary*");
    const metrics = () =>
      editor.evaluate((field) => ({
        width: field.clientWidth,
        top: field.scrollTop,
        height: field.offsetHeight,
        page: field.closest(".jira-full").scrollTop,
        gutter: getComputedStyle(field).scrollbarGutter,
        scroll: getComputedStyle(field).overflowY,
        bounce: getComputedStyle(field).overscrollBehaviorY,
      }));
    const short = await metrics();
    const long = Array.from({ length: 60 }, (_, i) => "Line " + i + " · Keep a stable reading position").join(
      "\n",
    );
    await editor.fill(long);
    await editor.evaluate((field) => {
      const from = field.value.indexOf("Line 30");
      field.setSelectionRange(from, from + 7);
      field.scrollTop = Math.round(field.scrollHeight / 2) - 48;
    });
    const before = await metrics();
    assert.ok(before.top > 100);
    assert.equal(before.width, short.width);
    assert.equal(before.height, short.height);
    assert.equal(before.scroll, "scroll");
    assert.equal(before.bounce, "none");
    await editor.hover();
    assert.deepEqual(await metrics(), before);
    await button("Bold", full).click();
    await page.waitForFunction(() => {
      const field = document.activeElement;
      return field instanceof HTMLTextAreaElement && field.selectionEnd === field.selectionStart + 7;
    });
    assert.deepEqual(await metrics(), before);
    await shot("long");
    await button("Preview", full).click();
    const previewText = full.locator(".jira-description-preview");
    await previewText.getByText("Line 30", { exact: true }).waitFor();
    assert.equal(await previewText.evaluate((el) => el.offsetHeight), before.height);
    await button("Write", full).click();
    await editor.waitFor();
    assert.deepEqual(await metrics(), before);
    assert.equal(
      await editor.evaluate((el) => el.value.slice(el.selectionStart, el.selectionEnd)),
      "Line 30",
    );
    await editor.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await editor.hover();
    const bottom = await metrics();
    await page.mouse.wheel(0, 360);
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    assert.deepEqual(await metrics(), bottom);
    await editor.fill("h2. Release plan\n\n* One\n* Two");
    await shot("page");
    await button("Save", full).click();
    await full.locator(".jira-description li").last().waitFor();
    assert.equal(await full.locator(".jira-description li").count(), 2);
    await button("Edit", full).click();
    const dialog = page.locator(".jira-fields-dialog");
    await dialog.getByLabel("Description", { exact: true }).waitFor();
    await shot("fields");
    await dialog.getByLabel("Description", { exact: true }).fill("Final description");
    await dialog.getByRole("button", { name: /Save changes/ }).click();
    await dialog.waitFor({ state: "detached" });
    await full.locator(".jira-description").getByText("Final description", { exact: true }).waitFor();
    await full.locator(".jira-description").dblclick();
    await editor.fill("Keep my draft");
    const competing = await call("jira/update", {
      jira: { ...jira, update: { description: "Changed in Jira" } },
    });
    assert.ok(competing.ok);
    await button("Save", full).click();
    await full
      .locator(".jira-inline-description [role=alert]")
      .filter({ hasText: "changed in Jira" })
      .waitFor();
    assert.equal(await editor.inputValue(), "Keep my draft");
    assert.equal((await read()).description, "Changed in Jira");
    await button("Cancel", full).click();
    await full.locator(".jira-description").getByText("Changed in Jira", { exact: true }).waitFor();
    await full.locator(".jira-description").dblclick();
    await page.waitForFunction(
      () => document.querySelector(".jira-inline-description textarea")?.value === "Changed in Jira",
    );
    await editor.fill("");
    await button("Save", full).click();
    await button("Add a description…", full).waitFor();
    await button("Add a description…", full).click();
    await editor.fill("Restored");
    await button("Save", full).click();
    await full.locator(".jira-description").getByText("Restored", { exact: true }).waitFor();
    await settings({ uiLanguage: "ru", themeMode: "light" });
    await page.reload();
    await card.click();
    await panel.locator(".jira-description").dblclick();
    await panel.getByLabel("Описание", { exact: true }).waitFor();
    await shot("ru");
    await editor.press("Escape");
    await button("Изменить поля Jira", panel).click();
    await dialog.waitFor();
    await shot("ru-fields");
    assert.deepEqual(errors, []);
    console.log(
      "Jira description in preview, page and full editor, markup, failure, stale write, clear, cancel and retry passed",
    );
  } catch (e) {
    await shot("failure");
    throw e;
  } finally {
    await browser?.close();
    await preview.close();
  }
}
smoke().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
