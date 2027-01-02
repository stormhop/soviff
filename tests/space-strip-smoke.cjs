const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke() {
  const preview = await startTempPreview("tovvu-space-switcher-", process.env, { fixture: "demo" });
  const shots = process.env.SMOKE_SHOTS;
  let browser, page;
  const shot = async (name) => {
    if (!shots) return;
    await fs.mkdir(shots, { recursive: true });
    await page.screenshot({ path: path.join(shots, name + ".png") });
  };
  try {
    browser = await (process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium).launch();
    page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(7000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const post = async (route, data = {}) => {
      const response = await page.request.post(preview.url + "/api/" + route, { data });
      assert.ok(response.ok(), await response.text());
      return response.json();
    };
    const looks = [["Работа", "briefcase", "green"], ["Хорнибокс", "game", "neutral"], ["Учеба", "study", "blue"], ["Личные проекты", "code", "amber"], ["Музыка", "music", "magenta"], ["Клиент", "building", "teal"], ["Очень длинное название последней области", "leaf", "lime"]];
    const spaces = looks.map(([name, icon, color], i) => ({ id: "s" + i, name, icon, color }));
    await post("settings/set", { patch: { onboarding: { done: true }, uiLanguage: "ru", themeMode: "dark", spaces } });
    for (const [id, spaceId] of [["atlas", "s0"], ["beacon", "s1"], ["harbor", "s6"]]) await post("project/update", { id, patch: { spaceId } });
    const extra = (body, keep, make) => {
      const list = Array.isArray(body) ? body : body.items;
      const base = list.find(keep);
      if (base) for (const id of ["s2", "s3", "s4", "s5"]) list.push(make(base, id));
      return body;
    };
    await page.route("**/api/projects/list", async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, json: extra(await response.json(), (item) => item.id === "beacon", (base, id) => ({ ...base, id: "p-" + id, displayName: "Project " + id, path: base.path + id, spaceId: id })) });
    });
    await page.route("**/api/workspaces/list", async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, json: extra(await response.json(), (item) => item.id === "beacon-main", (base, id) => ({ ...base, id: "w-" + id, projectId: "p-" + id, path: base.path + id })) });
    });
    await page.route("**/api/workspace/tabs/list", async (route) => {
      const response = await route.fetch();
      const tabs = await response.json();
      const base = Object.values(tabs).flat().find((tab) => tab.contentType === "agent-session");
      (tabs["beacon-main"] ??= []).push({ ...base, id: "chat:broken", entityId: "broken" });
      await route.fulfill({ response, json: tabs });
    });
    await page.route("**/api/threads/list", async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      const base = body.threads[0];
      const add = (id, workspaceId, status, title, extra = {}) => body.threads.push({ ...base, id, workspaceId, status, title, needsDecision: false, archived: false, unread: false, ...extra });
      for (let i = 0; i < 6; i++) add("busy-" + i, "beacon-main", "running", "Work " + i);
      add("broken", "beacon-main", "failed", "Client build", { unread: true });
      add("closed", "w-s2", "completed", "Final review", { unread: true });
      for (const id of ["s2", "s3", "s4", "s5"]) add("run-" + id, "w-" + id, "running", "Work in " + id);
      add("asks", "harbor-main", "waiting_approval", "Database migration", { needsDecision: true });
      await route.fulfill({ response, json: body });
    });
    await page.goto(preview.url + "/#/welcome");
    const side = page.locator(".ws-sidebar");
    const header = side.locator(".workspace-titlebar");
    const switcher = header.locator(".ws-space-switcher");
    await switcher.waitFor();
    assert.equal(await switcher.count(), 1);
    assert.equal(await side.locator(".ws-space-tile").count(), 0);
    assert.equal(await header.locator(".brand-mark").count(), 1);
    const mark = switcher.locator(".brand-mark");
    const brandImage = mark.locator("img");
    await brandImage.evaluate(image => image.decode());
    assert.equal(await brandImage.getAttribute("src"), "/tovvu.png");
    const slot = await mark.boundingBox();
    assert.equal(slot.width, 22);
    assert.equal(slot.height, 22);
    assert.deepEqual(await brandImage.boundingBox(), { x: slot.x + 3, y: slot.y + 3, width: 16, height: 16 });
    assert.ok((await switcher.textContent()).includes("Работа"));
    await switcher.locator(".ws-space-other-waiting").waitFor();
    await shot("header");
    await switcher.click();
    const menu = page.getByRole("menu");
    await menu.waitFor();
    const items = menu.getByRole("menuitemradio");
    await items.nth(0).waitFor();
    assert.equal(await items.count(), 7);
    for (const space of spaces) await items.filter({ hasText: space.name }).first().waitFor();
    assert.equal(await items.first().locator(".ws-space-option-icon").count(), 1);
    assert.match(await items.first().locator(".ws-space-option-count").innerText(), /^\d+$/);
    assert.equal(await items.first().locator(".ws-space-option-detail").count(), 1);
    const menuBounds = await menu.boundingBox();
    assert.ok(menuBounds.width <= 344 && menuBounds.x >= 0 && menuBounds.x + menuBounds.width <= 1280);
    const tile = await items.first().locator(".ws-space-option-icon").boundingBox();
    assert.equal(tile.width, 28);
    assert.equal(tile.height, 28);
    const check = await items.first().locator(".lucide-check").boundingBox();
    assert.ok(check.x > menuBounds.x + menuBounds.width - 40);
    assert.equal(await items.first().locator("kbd").count(), 0);
    const shortcutText = await items.nth(1).locator("kbd").innerText();
    assert.match(shortcutText, /[⌃]|Ctrl|Alt/);
    await items.nth(1).getByText(/Ошибка: 1.*Работает: 6/).waitFor();
    await items.nth(6).getByText(/Ждёт вас: 1/).waitFor();
    await shot("menu");
    if (shots) await menu.screenshot({ path: path.join(shots, "picker.png") });
    await items.nth(1).click();
    await switcher.getByText("Хорнибокс", { exact: true }).waitFor();
    await menu.waitFor({ state: "detached" });
    const modifier = (await page.locator("html").getAttribute("data-os")) === "mac" ? "Control" : "Alt";
    await switcher.press(modifier + "+1");
    await switcher.getByText("Работа", { exact: true }).waitFor();
    const handle = await page.locator(".col-side .resizer").boundingBox();
    await page.mouse.move(handle.x + handle.width / 2, 220);
    await page.mouse.down();
    await page.mouse.move(handle.x + handle.width / 2 - 52, 220, { steps: 4 });
    await page.mouse.up();
    assert.equal((await page.locator(".col-side").boundingBox()).width, 220);
    const headerBox = await header.boundingBox();
    assert.equal(await header.evaluate((element) => element.scrollWidth <= element.clientWidth), true);
    for (const control of await header.locator("button").all()) {
      const bounds = await control.boundingBox();
      assert.ok(bounds.x >= headerBox.x && bounds.x + bounds.width <= headerBox.x + headerBox.width);
    }
    await shot("narrow-header");
    const input = page.locator(".xterm-helper-textarea:visible");
    await page.goto(preview.url + "/#screen=workspaces&ws=pagination&tab=terminal");
    await input.waitFor();
    await input.focus();
    await page.keyboard.press(modifier + "+2");
    await switcher.getByText("Работа", { exact: true }).waitFor();
    assert.deepEqual(errors, []);
    console.log("Space switcher menu, waiting indicator, direct shortcuts and narrow header passed");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch((error) => { console.error(error); process.exitCode = 1; });
