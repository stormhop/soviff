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
    const post = async (route, data) => {
      const response = await page.request.post(preview.url + "/api/" + route, { data });
      assert.ok(response.ok(), await response.text());
      return response.json();
    };
    const spaceOf = async (id) => (await post("projects/list", {})).find((project) => project.id === id).spaceId;
    await post("settings/set", { patch: { onboarding: { done: true }, uiLanguage: "en", themeMode: "dark" } });
    await page.goto(preview.url);
    const side = page.locator(".ws-sidebar");
    const titles = side.locator(".ws-project-title .truncate");
    const listed = async (...names) => {
      await page.waitForFunction((expected) =>
        [...document.querySelectorAll(".ws-project-title .truncate")].map((el) => el.textContent).join() === expected,
      names.join());
    };
    const switcher = side.locator(".ws-space-switcher");
    const choose = async (name) => {
      await switcher.click();
      await page.getByRole("menuitemradio", { name }).click();
      await page.getByRole("menu").waitFor({ state: "detached" });
    };
    await titles.first().waitFor();
    assert.equal(await switcher.count(), 0);

    await side.getByRole("button", { name: "Atlas", exact: true }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Move to space" }).click();
    await page.getByRole("menuitem", { name: "New space…" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await dialog.getByRole("alert").getByText("Name every space").waitFor();
    const names = dialog.getByRole("textbox", { name: "Space name" });
    await names.fill("Work");
    await dialog.getByRole("button", { name: "Projects in Work: 1" }).waitFor();
    await dialog.getByRole("button", { name: "Add space" }).click();
    await names.nth(1).fill("Study");
    await dialog.getByRole("button", { name: "Icon and color of Study" }).click();
    await page.getByRole("button", { name: "Book", exact: true }).click();
    await shot("dialog-look");
    await page.keyboard.press("Escape");
    await dialog.getByRole("button", { name: "Projects in Study: 0" }).click();
    await page.getByRole("menuitemcheckbox", { name: "Beacon" }).click();
    await shot("dialog-projects");
    await page.keyboard.press("Escape");
    await dialog.getByRole("button", { name: "Add space" }).click();
    await names.nth(2).fill("Personal");
    await shot("dialog");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    assert.equal(await spaceOf("beacon") !== await spaceOf("atlas"), true);
    await listed("Atlas", "Beacon", "Harbor");
    await side.getByRole("button", { name: /^No space/ }).waitFor();
    const heading = side.locator(".ws-projects-heading");
    await heading.locator(".ws-space-switcher").waitFor();
    assert.equal(await side.getByRole("button", { name: "Projects", exact: true }).count(), 1);
    assert.ok((await heading.boundingBox()).height <= 40, "the space switcher and list actions must share one row");
    const switcherTop = (await switcher.boundingBox()).y;
    await side.locator(".ws-rail").getByRole("button", { name: /^Chats/ }).click();
    await side.getByRole("heading", { name: "Chats", exact: true }).waitFor();
    assert.equal((await switcher.boundingBox()).y, switcherTop);
    await side.locator(".ws-rail").getByRole("button", { name: "Projects", exact: true }).click();
    await heading.waitFor();
    await shot("all");

    await choose(/^Study/);
    await listed("Beacon");
    await page.getByRole("button", { name: /Needs you in other spaces: 1/ }).waitFor();
    await switcher.click();
    await shot("switcher");
    await page.keyboard.press("Escape");
    const rail = side.locator(".ws-rail");
    await rail.getByRole("button", { name: "Chats", exact: true }).click();
    assert.equal(await side.locator("[data-panel-chat]").count(), 0);
    await rail.getByRole("button", { name: "Activity", exact: true }).click();
    await side.getByText("No activity yet.").waitFor();
    await choose(/^Work/);
    await side.locator("[data-activity-inbox-key]").first().waitFor();
    await rail.getByRole("button", { name: "Chats", exact: true }).click();
    await side.locator("[data-panel-chat]").first().waitFor();
    await rail.getByRole("button", { name: "Projects", exact: true }).click();
    await listed("Atlas");
    await shot("work");

    await choose(/^Personal/);
    await side.getByText("No projects in this space yet").waitFor();
    await shot("empty");
    const root = path.join(preview.dir, "notes");
    await fs.mkdir(root);
    await side.getByRole("button", { name: "Add project", exact: true }).click();
    await page.getByRole("menuitem", { name: "Create new project…" }).click();
    await dialog.waitFor();
    await dialog.getByRole("textbox").first().fill(root);
    await dialog.getByRole("textbox").last().fill("Diary");
    await dialog.getByRole("button", { name: /^Create/ }).click();
    await dialog.waitFor({ state: "detached" });
    await listed("Diary");

    await rail.getByRole("button", { name: "Workspace board", exact: true }).click();
    const board = page.locator(".workspace-board");
    const cards = async (expected) => page.waitForFunction((count) =>
      document.querySelectorAll(".workspace-board [data-row-id]").length === count, expected);
    const boardSpace = async (name) => {
      await board.getByRole("combobox", { name: "Space" }).click();
      await page.getByRole("option", { name, exact: true }).click();
    };
    await boardSpace("Work");
    await board.locator("[data-row-id=pagination]").waitFor();
    await shot("board");
    await boardSpace("Study");
    await cards(0);
    await boardSpace("Personal");
    await listed("Diary");
    await board.getByRole("button", { name: "Close workspace board" }).click();

    const inboxes = [];
    await page.route("**/api/integrations/accounts", (r) => r.fulfill({ json: {
      active: { GitHub: "me" }, accounts: [{ id: "me", login: "me", host: "github.com", provider: "GitHub" }],
    } }));
    await page.route("**/api/hosted/source", (r) =>
      r.fulfill({ json: r.request().postDataJSON().projectId === "beacon" ? "" : "GitHub" }));
    await page.route("**/api/hosted/inbox**", (r) => {
      inboxes.push(r.request().postDataJSON());
      return r.fulfill({ json: [] });
    });
    const request = async (matches) => {
      for (let i = 0; i < 50 && !inboxes.some(matches); i++) await page.waitForTimeout(100);
      assert.ok(inboxes.some(matches), JSON.stringify(inboxes));
    };
    await page.evaluate(() => localStorage.setItem("soviff.tasks.provider.v1", "GitHub"));
    await rail.getByRole("button", { name: "Tasks", exact: true }).click();
    const tasks = page.locator(".tasks-page");
    const taskSpace = async (name) => {
      await tasks.getByRole("combobox", { name: "Space" }).click();
      await page.getByRole("option", { name, exact: true }).click();
    };
    await taskSpace("Work");
    await request((body) => body.projectIds?.join() === "atlas" && !body.projectId);
    await tasks.getByRole("radio", { name: "Issues" }).or(tasks.getByRole("tab", { name: "Issues" })).first().click();
    await request((body) => body.issueFilter && body.projectIds?.join() === "atlas");
    inboxes.length = 0;
    await taskSpace("Study");
    await tasks.getByText("No GitHub repositories in this space").waitFor();
    assert.deepEqual(inboxes, []);
    await shot("tasks-empty");
    await tasks.getByRole("button", { name: "All projects", exact: true }).click();
    await request((body) => !body.projectIds && !body.projectId);
    await shot("tasks");
    await taskSpace("Personal");
    await page.goBack();
    await page.locator("[data-workspace-layout]").first().waitFor();
    await choose(/^Personal/);
    await listed("Diary");

    const jump = async (query) => {
      await page.keyboard.press("ControlOrMeta+J");
      const input = page.getByRole("dialog").getByRole("combobox");
      await input.fill(query);
      const first = page.getByRole("option").filter({ hasText: /Diary|Atlas|Beacon|Harbor/ }).first();
      await first.waitFor();
      const text = await first.innerText();
      await shot("jump-" + query);
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "detached" });
      return text;
    };
    assert.match(await jump("a"), /Diary/);
    await choose(/^Work/);
    await listed("Atlas");
    assert.match(await jump("a"), /Atlas/);
    await choose(/^Personal/);
    await listed("Diary");

    const hash = () => new URL(page.url()).hash;
    const diary = hash();
    await choose(/^Study/);
    await listed("Beacon");
    await page.evaluate(() => { location.hash = location.hash.replace(/ws=[^&]+.*/, "ws=beacon-main"); });
    await page.waitForFunction(() => location.hash.includes("ws=beacon-main"));
    await choose(/^Personal/);
    await listed("Diary");
    await page.waitForFunction((id) => location.hash.includes(id), diary.match(/ws=[^&]+/)[0]);
    await page.evaluate(() => { location.hash = location.hash.replace(/ws=[^&]+.*/, "ws=beacon-main"); });
    await listed("Beacon");
    await page.reload();
    await listed("Beacon");

    await page.keyboard.press("ControlOrMeta+Shift+S");
    await listed("Diary");
    await page.keyboard.press("ControlOrMeta+Shift+S");
    await listed("Atlas", "Beacon", "Diary", "Harbor");

    await side.locator("[data-sidebar-chat]").filter({ hasText: "New chat" }).waitFor();
    const settled = async (name) => {
      const row = side.getByRole("button", { name, exact: true });
      let box = await row.boundingBox();
      for (let same = 0; same < 5;) {
        await page.waitForTimeout(60);
        const next = await row.boundingBox();
        same = next.y === box.y ? same + 1 : 0;
        box = next;
      }
      return box;
    };
    const from = await settled("Harbor");
    const to = await side.getByRole("button", { name: "Beacon", exact: true }).boundingBox();
    await page.mouse.move(from.x + 40, from.y + 12);
    await page.mouse.down();
    await page.mouse.move(from.x + 40, from.y - 20, { steps: 5 });
    await page.mouse.move(to.x + 40, to.y + 4, { steps: 12 });
    await shot("drag");
    await page.mouse.up();
    await listed("Atlas", "Harbor", "Beacon", "Diary");
    assert.equal(await spaceOf("harbor"), await spaceOf("beacon"));

    const manage = async () => {
      await switcher.click();
      await page.getByRole("menuitem", { name: "Manage spaces…" }).click();
    };
    await manage();
    await dialog.getByRole("button", { name: "Defaults for Study" }).click();
    const defaults = dialog.getByRole("group", { name: "Defaults for Study" });
    for (const [field, value] of [
      ["Agent permissions", "Ask for approval"],
      ["Notifications", "Only when an agent needs you"],
      ["GitHub account", "CLI · gh"],
    ]) {
      await defaults.getByRole("combobox", { name: field }).click();
      await page.getByRole("option", { name: value, exact: true }).click();
    }
    await shot("dialog-defaults");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    const saved = (await post("settings/get", {})).spaces.find((space) => space.name === "Study");
    assert.equal(saved.permissionMode, "ask");
    assert.equal(saved.notifications, "attention");
    assert.deepEqual(saved.accounts, { GitHub: "cli" });
    const chat = await post("chat/create", { workspaceId: "beacon-main", title: "Scoped", provider: "codex" });
    assert.equal(chat.settings.mode, "ask");
    inboxes.length = 0;
    await rail.getByRole("button", { name: "Tasks", exact: true }).click();
    await taskSpace("Study");
    await request((body) => body.projectIds?.join() === "harbor" && body.account.siteId === "");
    assert.ok(inboxes.every((body) => !body.projectIds || body.account.siteId === ""), JSON.stringify(inboxes));
    await taskSpace("Work");
    await request((body) => body.projectIds?.join() === "atlas" && body.account.siteId === "me");
    await taskSpace("All projects");
    await page.goBack();

    await manage();
    await dialog.getByRole("button", { name: "Delete Study" }).click();
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    await listed("Atlas", "Diary", "Harbor", "Beacon");
    assert.ok(!await spaceOf("beacon"));

    await post("settings/set", { patch: { uiLanguage: "ru", themeMode: "light" } });
    await page.setViewportSize({ width: 900, height: 560 });
    await page.reload();
    await switcher.waitFor();
    await shot("all-ru-light");
    await switcher.click();
    await page.getByRole("menuitem", { name: "Управление областями…" }).click();
    await dialog.waitFor();
    const overflow = await dialog.evaluate((el) => el.scrollWidth - el.clientWidth);
    assert.ok(overflow <= 0, "dialog overflows by " + overflow);
    await shot("dialog-ru-light");
    assert.deepEqual(errors, []);
    console.log("Spaces: creation, filtering, switching, dragging and deletion passed");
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
