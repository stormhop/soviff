const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-spaces-", process.env, { fixture: "demo" });
  const shots = process.env.SMOKE_SHOTS;
  let browser;
  try {
    browser = await (process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium).launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(7000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const shot = async (name) => {
      if (!shots) return;
      await fs.mkdir(shots, { recursive: true });
      await page.screenshot({ path: path.join(shots, name + ".png") });
    };
    const post = async (route, data = {}) => {
      const response = await page.request.post(preview.url + "/api/" + route, { data });
      assert.ok(response.ok(), await response.text());
      return response.json();
    };
    const saved = async (name) => (await post("settings/get")).spaces.find((space) => space.name === name);
    const spaceOf = async (id) => (await post("projects/list")).find((project) => project.id === id).spaceId;
    await post("settings/set", { patch: { onboarding: { done: true }, uiLanguage: "en", themeMode: "dark" } });

    const accounts = [
      { id: "lab-work", login: "alex", host: "gitlab.work.test", provider: "GitLab" },
      { id: "lab-study", login: "student", host: "gitlab.study.test", provider: "GitLab" },
    ];
    const inboxes = [];
    let rejected = "";
    await page.route("**/api/integrations/accounts", (r) => {
      const body = r.request().postDataJSON();
      if (body.action === "connect") rejected = "";
      return r.fulfill({ json: { accounts, id: body.id } });
    });
    await page.route("**/api/integrations/project-hosts", (r) => r.fulfill({ json: { atlas: "gitlab.work.test", beacon: "gitlab.study.test", harbor: "gitlab.work.test" } }));
    await page.route("**/api/hosted/source", (r) => r.fulfill({ json: r.request().postDataJSON().projectId === "harbor" ? "" : "GitLab" }));
    await page.route("**/api/hosted/inbox**", (r) => {
      const body = r.request().postDataJSON();
      if (r.request().url().endsWith("/inbox")) inboxes.push(body);
      if (rejected && body.account.siteId === rejected)
        return r.fulfill({ status: 500, json: { error: "GitLab (gitlab.work.test): 401 Unauthorized", code: "unauthorized" } });
      return r.fulfill({ json: [] });
    });

    await page.goto(preview.url);
    const side = page.locator(".ws-sidebar");
    const listed = (...names) => page.waitForFunction((expected) =>
      [...document.querySelectorAll(".ws-project-title .truncate")].map((el) => el.textContent).join() === expected, names.join());
    const switcher = side.locator(".ws-space-switcher");
    const sources = () => side.locator("[data-task-source]").evaluateAll((rows) => rows.map((row) => row.getAttribute("aria-label")));
    const dialog = page.getByRole("dialog").last();
    const menu = async (name) => {
      await switcher.click();
      await page.getByRole("menuitem", { name }).click();
    };
    const choose = async (name) => {
      await switcher.click();
      await page.getByRole("menuitemradio", { name }).click();
      await page.getByRole("menu").waitFor({ state: "detached" });
    };
    const settingsClosed = async () => {
      await page.getByRole("button", { name: "Close settings" }).click();
      await page.locator(".settings-dialog").waitFor({ state: "detached" });
    };

    await listed("Atlas", "Beacon", "Harbor");
    assert.match(await switcher.getAttribute("aria-label"), /^Space: My space/);
    const order = await side.locator(".ws-space-switcher, .ws-search, .ws-projects-heading, .ws-nav").evaluateAll((nodes) => nodes.map((node) => node.classList.contains("ws-search") ? "ws-search" : node.classList.contains("ws-space-switcher") ? "ws-space-switcher" : node.classList.contains("ws-nav") ? "ws-nav" : "ws-projects-heading"));
    assert.deepEqual(order, ["ws-space-switcher", "ws-search", "ws-projects-heading", "ws-nav"]);

    await menu("New space…");
    assert.ok(await dialog.getByRole("button", { name: "Create", exact: true }).isDisabled());
    await dialog.getByRole("textbox", { name: "Space name" }).fill("My space");
    await dialog.getByRole("button", { name: "Create", exact: true }).click();
    await dialog.getByRole("alert").getByText("Space names must be different").waitFor();
    await dialog.getByRole("textbox", { name: "Space name" }).fill("Work");
    await dialog.getByRole("combobox", { name: "GitLab" }).click();
    await page.getByRole("option", { name: /gitlab\.work\.test/ }).click();
    await shot("create");
    await dialog.getByRole("button", { name: "Create", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    assert.match(await switcher.getAttribute("aria-label"), /^Space: Work/);
    await page.getByRole("heading", { name: "Work", exact: true }).waitFor();
    await side.getByText("No projects in this space yet").waitFor();
    assert.equal(await page.locator(".home-context").count(), 0, "an empty space must not show a project of another space");
    assert.deepEqual(await sources(), ["GitLab"]);
    await shot("empty");
    const work = (await saved("Work")).id;

    for (const close of [() => page.keyboard.press("Escape"), () => page.mouse.click(1000, 700)]) {
      await switcher.click();
      await page.getByRole("menuitemradio", { name: /^My space/ }).waitFor();
      assert.notEqual(await page.evaluate(() => getComputedStyle(document.body).pointerEvents), "none", "the space menu must not restyle the whole page");
      await page.waitForTimeout(100);
      await close();
      await page.getByRole("menu").waitFor({ state: "detached" });
    }
    assert.match(await switcher.getAttribute("aria-label"), /^Space: Work/);
    await switcher.click();
    const choices = page.getByRole("menuitemradio");
    await choices.filter({ hasText: "Work" }).getByText("GitLab", { exact: true }).waitFor();
    await shot("switcher");
    await choices.filter({ hasText: "My space" }).press("Enter");
    await page.getByRole("menu").waitFor({ state: "detached" });
    assert.match(await switcher.getAttribute("aria-label"), /^Space: My space/);
    await side.getByRole("button", { name: "Atlas", exact: true }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Move to space" }).click();
    await page.getByRole("menuitem", { name: "Work", exact: true }).click();
    await dialog.getByRole("heading", { name: "Move Atlas?" }).waitFor();
    assert.notEqual(await spaceOf("atlas"), work);
    await shot("move");
    await dialog.getByRole("button", { name: "Move", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    assert.equal(await spaceOf("atlas"), work);

    await side.getByRole("button", { name: "Beacon", exact: true }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Move to space" }).click();
    await page.getByRole("menuitem", { name: "New space…" }).click();
    await dialog.getByRole("textbox", { name: "Space name" }).fill("Study");
    await dialog.getByRole("button", { name: "Create", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    await listed("Beacon");
    await switcher.locator(".ws-space-other-waiting").waitFor();
    await switcher.click();
    await page.getByRole("menuitemradio", { name: /^Work.*Needs you: 1/ }).waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("menu").waitFor({ state: "detached" });
    assert.deepEqual(await sources(), []);

    await side.getByRole("button", { name: "Connect Jira, GitLab or GitHub…" }).click();
    await page.getByRole("button", { name: "Connect GitLab", exact: true }).click();
    const connect = dialog.getByRole("button", { name: "Connect", exact: true });
    assert.ok(await connect.isDisabled(), "no account is chosen in advance");
    await dialog.getByRole("radio", { name: /gitlab\.study\.test/ }).click();
    await shot("connect");
    await connect.click();
    await page.getByRole("button", { name: "Change the GitLab account" }).click();
    await page.getByRole("menuitem", { name: "Open GitLab", exact: true }).waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("menu").waitFor({ state: "detached" });
    assert.deepEqual((await saved("Study")).accounts, { GitLab: "lab-study" });
    assert.deepEqual((await saved("Work")).accounts, { GitLab: "lab-work" });
    await page.getByRole("combobox", { name: "Agent permissions" }).click();
    await page.getByRole("option", { name: "Ask for approval", exact: true }).click();
    await page.waitForFunction(() => document.querySelector("#space-permissions")?.textContent.includes("Ask for approval"));
    await page.getByRole("switch", { name: "Agents can reply in reviews and create MRs" }).click();
    for (let i = 0; i < 50 && !(await saved("Study")).agentWrites?.GitLab; i++) await page.waitForTimeout(100);
    assert.deepEqual((await saved("Study")).agentWrites, { GitLab: true });
    assert.ok(await page.getByRole("button", { name: "Delete space" }).isDisabled());
    await shot("settings");
    await settingsClosed();
    const chat = await post("chat/create", { workspaceId: "beacon-main", title: "Scoped", provider: "codex" });
    assert.equal(chat.settings.mode, "ask");

    await side.locator('[data-task-source="gitlab"]').click();
    const requested = async (account, space, projects) => {
      const matches = (body) => body.account.siteId === account && body.spaceId === space && body.projectIds?.join() === projects;
      for (let i = 0; i < 60 && !inboxes.some(matches); i++) await page.waitForTimeout(100);
      assert.ok(inboxes.some(matches), JSON.stringify(inboxes));
    };
    const study = (await saved("Study")).id;
    await requested("lab-study", study, "beacon");
    inboxes.length = 0;
    await choose(/^Work/);
    await requested("lab-work", work, "atlas");
    assert.ok(inboxes.every((body) => body.account.siteId === "lab-work"), "requests must not use the account of another space");
    assert.equal(await page.locator(".tasks-page").getByRole("combobox", { name: /^(Space|Active account)$/ }).count(), 0);

    rejected = "lab-work";
    await page.locator(".tasks-page").getByRole("button", { name: "Refresh", exact: true }).click();
    await page.getByRole("heading", { name: "gitlab.work.test did not accept the token" }).waitFor();
    await side.getByRole("img", { name: "Token rejected" }).waitFor();
    await shot("rejected");
    await choose(/^Study/);
    await page.locator(".gl-toolbar").waitFor();
    assert.equal(await side.getByRole("img", { name: "Token rejected" }).count(), 0);
    await choose(/^Work/);
    await page.getByRole("button", { name: "Update token", exact: true }).click();
    await dialog.getByLabel("New token").fill("fixture");
    await dialog.getByRole("button", { name: "Check and save" }).click();
    await dialog.waitFor({ state: "detached" });
    await page.locator(".gl-toolbar").waitFor();
    await choose(/^My space/);
    await page.waitForFunction(() => location.hash.startsWith("#/welcome"));
    await page.locator(".tasks-page").waitFor({ state: "detached" });
    await shot("service-missing");

    await side.getByRole("button", { name: "Activity inbox", exact: true }).click();
    const event = page.locator(".inbox-screen").locator("[data-activity-inbox-key]").first();
    await event.waitFor();
    assert.match(await event.innerText(), /Atlas/);
    await event.locator(".inbox-event-place").filter({ hasText: "Work" }).waitFor();
    await shot("inbox");
    await side.getByRole("button", { name: "Activity inbox", exact: true }).click();

    await choose(/^Study/);
    await page.keyboard.press("ControlOrMeta+J");
    await page.getByRole("dialog").getByRole("combobox").fill("atlas");
    const found = page.getByRole("option").filter({ hasText: "Atlas" }).first();
    await found.waitFor();
    assert.match(await found.innerText(), /Work/);
    await shot("jump");
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "detached" });

    await page.evaluate(() => { location.hash = "#screen=workspaces&ws=pagination"; });
    await listed("Atlas");
    assert.match(await switcher.getAttribute("aria-label"), /^Space: Work/);
    await page.reload();
    await listed("Atlas");
    await page.keyboard.press("ControlOrMeta+Shift+S");
    await listed("Beacon");

    const lab = side.locator('[data-task-source="gitlab"]');
    await lab.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Turn off in this space" }).click();
    await lab.waitFor({ state: "detached" });
    assert.deepEqual(Object.values((await saved("Study")).pausedAccounts).length, 1);
    await page.getByRole("button", { name: "Undo" }).click();
    await lab.waitFor();

    await menu("Configure “Study”…");
    const use = page.getByRole("switch", { name: "Use GitLab in this space" });
    await use.click();
    await lab.waitFor({ state: "detached" });
    assert.equal(await page.getByRole("switch", { name: "Agents can reply in reviews and create MRs" }).count(), 0);
    await use.click();
    await lab.waitFor({ state: "attached" });
    await page.getByRole("button", { name: "Change the GitLab account" }).click();
    await page.getByRole("menuitem", { name: "Disconnect from the space…" }).click();
    await dialog.getByText(/its token will be deleted/).waitFor();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await dialog.getByRole("button", { name: "Connect Jira" }).waitFor();
    await post("project/update", { id: "beacon", patch: { spaceId: work } });
    const remove = page.getByRole("button", { name: "Delete space" });
    await page.waitForFunction(() => [...document.querySelectorAll("button")].some((button) => button.textContent === "Delete space" && !button.disabled));
    await remove.click();
    for (let i = 0; i < 50 && await saved("Study"); i++) await page.waitForTimeout(100);
    assert.equal(await saved("Study"), undefined);
    await settingsClosed();

    await choose(/^My space/);
    const harbor = (await post("workspaces/list", { projectId: "harbor" })).find((workspace) => workspace.isMain);
    await page.evaluate((id) => { location.hash = "#screen=workspaces&ws=" + id; }, harbor.id);
    await listed("Harbor");
    await page.locator(`[data-workspace-layout="${harbor.id}"]`).waitFor();
    await side.getByRole("button", { name: "Harbor", exact: true }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Remove project…" }).click();
    await page.route("**/api/project/remove", async (r) => {
      const response = await r.fetch();
      await new Promise((resolve) => setTimeout(resolve, 600));
      await r.fulfill({ response });
    });
    await page.getByRole("button", { name: "Remove project", exact: true }).click();
    await side.getByText("No projects in this space yet").waitFor();
    await page.waitForTimeout(800);
    assert.match(await switcher.getAttribute("aria-label"), /^Space: My space/, "removing the open project must not switch the space");
    assert.match(page.url(), /welcome/);

    await post("settings/set", { patch: { uiLanguage: "ru", themeMode: "light" } });
    await page.setViewportSize({ width: 900, height: 560 });
    await page.reload();
    await switcher.waitFor();
    await switcher.click();
    const settingsItem = page.getByRole("menuitem", { name: /^Настроить/ });
    await settingsItem.waitFor();
    await page.getByRole("menuitem", { name: "Новая область…" }).waitFor();
    await shot("switcher-ru-light");
    await settingsItem.click();
    const pane = page.locator(".set-inner");
    await pane.waitFor();
    assert.ok(await pane.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), "the space page overflows");
    await shot("settings-ru-light");
    assert.deepEqual(errors, []);
    console.log("Spaces: accounts, isolation, moving, rejected tokens, search, inbox and deletion passed");
  } catch (error) {
    if (browser) await browser.contexts()[0]?.pages()[0]?.screenshot({ path: path.join(shots || preview.dir, "failure.png") }).catch(() => {});
    throw error;
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
