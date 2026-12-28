const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-space-strip-", process.env, { fixture: "demo" });
  const shots = process.env.SMOKE_SHOTS;
  let browser;
  try {
    browser = await (process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium).launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce", deviceScaleFactor: 2 });
    page.setDefaultTimeout(7000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const shot = async (name) => {
      if (!shots) return;
      await fs.mkdir(shots, { recursive: true });
      await page.screenshot({ path: path.join(shots, name + ".png"), clip: { x: 0, y: 0, width: 640, height: 420 } });
    };
    const post = async (route, data = {}) => {
      const response = await page.request.post(preview.url + "/api/" + route, { data });
      assert.ok(response.ok(), await response.text());
      return response.json();
    };
    const looks = [["Работа", "briefcase", "green"], ["Хорнибокс", "game", "neutral"], ["Учеба", "study", "blue"], ["Личные проекты", "code", "amber"], ["Музыка", "music", "magenta"], ["Клиент", "building", "teal"], ["Очень длинное название последней области", "leaf", "lime"]];
    const spaces = looks.map(([name, icon, color], i) => ({ id: "s" + i, name, icon, color }));
    const use = (count, uiLanguage = "ru", themeMode = "dark") => post("settings/set", { patch: { onboarding: { done: true }, uiLanguage, themeMode, spaces: spaces.slice(0, count) } });
    await use(7);
    for (const [id, spaceId] of [["atlas", "s0"], ["beacon", "s1"], ["harbor", "s6"]]) await post("project/update", { id, patch: { spaceId } });
    let loud = false;
    const extra = (body, keep, make) => {
      const list = Array.isArray(body) ? body : body.items;
      const base = list.find(keep);
      if (base) for (const id of ["s2", "s3", "s4", "s5"]) list.push(make(base, id));
      return body;
    };
    await page.route("**/api/projects/list", async (r) => {
      const response = await r.fetch();
      await r.fulfill({ response, json: extra(await response.json(), (item) => item.id === "beacon", (base, id) => ({ ...base, id: "p-" + id, displayName: "Project " + id, path: base.path + id, spaceId: id })) });
    });
    await page.route("**/api/workspaces/list", async (r) => {
      const response = await r.fetch();
      await r.fulfill({ response, json: extra(await response.json(), (item) => item.id === "beacon-main", (base, id) => ({ ...base, id: "w-" + id, projectId: "p-" + id, path: base.path + id })) });
    });
    await page.route("**/api/workspace/tabs/list", async (r) => {
      const response = await r.fetch();
      const tabs = await response.json();
      const base = Object.values(tabs).flat().find((tab) => tab.contentType === "agent-session");
      (tabs["beacon-main"] ??= []).push({ ...base, id: "chat:broken", entityId: "broken" });
      await r.fulfill({ response, json: tabs });
    });
    await page.route("**/api/threads/list", async (r) => {
      const response = await r.fetch();
      const body = await response.json();
      const base = body.threads[0];
      const add = (id, workspaceId, status, title, extra) => body.threads.push({ ...base, id, workspaceId, status, title, needsDecision: false, archived: false, unread: false, ...extra });
      for (let i = 0; i < 6; i++) add("busy-" + i, "beacon-main", "running", "Тесты матчмейкинга " + i);
      add("broken", "beacon-main", "failed", "Сборка клиента", { unread: true });
      add("closed", "w-s2", "completed", "Final review", { unread: true });
      if (loud) for (const id of ["s2", "s3", "s4", "s5"]) add("run-" + id, "w-" + id, "running", "Работа в " + id);
      add("asks", "harbor-main", "waiting_approval", "Миграция базы");
      await r.fulfill({ response, json: body });
    });
    await page.goto(preview.url);
    const strip = page.locator(".ws-spaces");
    const row = () => strip.locator(":scope > button").evaluateAll((nodes) => nodes.map((node) => node.classList.contains("ws-space-switcher") ? "active" : node.textContent.replace("?", "") || "tile"));
    const states = () => strip.locator(".ws-space-tile").evaluateAll((nodes) => nodes.map((node) => node.querySelector(".ws-dot")?.dataset.state ?? ""));
    const settled = async (expected) => {
      await page.waitForFunction((count) => document.querySelectorAll(".ws-spaces > button").length === count, expected.length);
      assert.deepEqual(await row(), expected);
      assert.ok(await strip.evaluate((node) => node.lastElementChild.getBoundingClientRect().right <= node.getBoundingClientRect().right + 0.5), "the strip overflows");
    };
    const widths = async (width) => {
      const side = await page.locator(".ws-sidebar").boundingBox();
      const edge = await page.locator("section:has(.ws-sidebar) > .resizer").boundingBox();
      const x = edge.x + edge.width / 2;
      await page.mouse.move(x, 500);
      await page.mouse.down();
      await page.mouse.move(x + width - Math.round(side.width), 500, { steps: 4 });
      await page.mouse.up();
    };

    await settled(["active", "tile", "tile"]);
    const active = strip.locator(".ws-space-switcher");
    const background = () => active.evaluate((node) => getComputedStyle(node).backgroundColor);
    assert.equal(await background(), "rgba(0, 0, 0, 0)");
    await active.hover();
    assert.notEqual(await background(), "rgba(0, 0, 0, 0)");
    await page.mouse.move(900, 600);
    assert.equal(await background(), "rgba(0, 0, 0, 0)");
    assert.deepEqual((await states()).sort(), ["failed", "needs"], "quiet spaces and results of closed chats stay out of the strip");
    await shot("quiet");
    loud = true;
    await page.reload();
    await settled(["active", "tile", "tile", "tile", "+3"]);
    await page.waitForFunction(() => document.querySelector(".ws-space-tile .ws-dot")?.dataset.state === "failed");
    assert.deepEqual(await states(), ["failed", "working", "working", "needs"], "a new failure outranks running chats, and hidden spaces share a badge");
    await shot("strip");

    await strip.getByRole("button", { name: /Хорнибокс/ }).hover();
    const card = page.locator(".ws-space-card");
    await card.waitFor();
    assert.equal(await card.getByRole("button").count(), 6);
    assert.match(await card.innerText(), /Ошибка: 1 · Работает: 6/);
    assert.match(await page.locator(".ws-space-switcher").getAttribute("aria-label"), /Работа$/, "looking at a space must not switch to it");
    await shot("card");
    await page.mouse.move(900, 600);
    await card.waitFor({ state: "detached" });

    await strip.getByRole("button", { name: /^Ещё области: 3/ }).click();
    assert.match(await page.getByRole("menuitem").first().innerText(), /Очень длинное/, "a space that needs you comes first");
    await shot("more");
    await page.getByRole("menuitem").first().click();
    await page.getByRole("button", { name: /^Область: Очень длинное/ }).waitFor();
    await settled(["active", "tile", "tile", "tile", "+3"]);
    assert.deepEqual(await strip.locator(".ws-space-tile").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("aria-label").match(/«(.+)»/)?.[1])), ["Работа", "Хорнибокс", "Учеба", undefined], "the current space stays first and the others keep their order");
    await shot("active-last");

    await strip.locator(".ws-space-switcher").click();
    await page.getByRole("menuitemradio").first().waitFor();
    await shot("menu");
    await page.keyboard.press("Escape");
    await page.getByRole("menu").waitFor({ state: "detached" });

    await strip.getByRole("button", { name: /«Работа»/ }).focus();
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.activeElement?.className === "ws-space-switcher");
    await settled(["active", "tile", "tile", "tile", "+3"]);

    await widths(220);
    await settled(["active", "tile", "+5"]);
    await shot("narrow");
    await widths(460);
    await settled(["active", "tile", "tile", "tile", "tile", "tile", "tile"]);
    await shot("wide");
    await widths(272);

    await strip.locator(".ws-space-switcher").click();
    await page.getByRole("menuitem", { name: "Новая область…" }).click();
    await page.getByRole("dialog").getByRole("button", { name: /^Иконка и цвет/ }).click();
    const look = page.locator("[data-slot=popover-content]");
    await look.getByRole("button", { name: "Синий" }).click();
    const taken = look.getByRole("button", { name: "Шапочка выпускника. Занято областью «Учеба»" });
    await taken.hover();
    await page.getByRole("tooltip").waitFor();
    if (shots) await page.screenshot({ path: path.join(shots, "look.png") });
    await taken.click({ force: true });
    assert.equal(await taken.getAttribute("aria-pressed"), "false");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "detached" });

    const toggle = page.getByRole("button", { name: "Показать или скрыть боковую панель" });
    assert.equal(await page.locator(".shell-attention").count(), 0);
    await toggle.click();
    await page.locator(".shell-attention").waitFor();
    await shot("collapsed");
    await toggle.click();

    await use(5, "ru", "light");
    await page.reload();
    await settled(["active", "tile", "tile", "tile", "tile"]);
    await strip.getByRole("button", { name: /Хорнибокс/ }).hover();
    await card.waitFor();
    await shot("light-five");
    await use(1);
    await page.reload();
    await settled(["active"]);
    await shot("single");
    assert.deepEqual(errors, []);
    console.log("Space strip: states, cards, overflow, widths, free looks and the collapsed dot passed");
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
