const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview, buildFixture } = require("./lib/temp-preview.cjs");

async function smoke() {
  const preview = await startTempPreview("tovvu-projectless-");
  const shots = process.env.SMOKE_SHOTS;
  let browser, page;
  const shot = async (name) => {
    if (!shots || !page) return;
    await fs.mkdir(shots, { recursive: true });
    await page.screenshot({ path: path.join(shots, name + ".png") });
  };
  const errors = [];
  try {
    const fake = path.join(preview.dir, "fakeagent");
    buildFixture("fakeagent", fake);
    const scenario = path.join(preview.dir, "scenario.jsonl");
    await fs.writeFile(
      scenario,
      JSON.stringify({ op: "text_delta", text: "Готово. Для пилота выберите небольшую группу." }) + "\n",
    );
    browser = await (process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium).launch();
    page = await browser.newPage({ viewport: { width: 1200, height: 760 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(7500);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("response", (response) => {
      if (response.status() >= 400 && response.url().includes("/api/"))
        console.error(response.status(), response.url());
    });
    const post = async (route, data = {}) => {
      const res = await page.request.post(preview.url + "/api/" + route, { data });
      assert.ok(res.ok(), await res.text());
      return res.json();
    };
    const settings = (patch) => post("settings/set", { patch });
    await post("agent/configure", {
      agent: {
        providers: ["general", "work"].map((id) => ({
          id,
          kind: "fake",
          name: id === "work" ? "Work Agent" : "Test Agent",
          binary: fake,
          model: "test-model",
          scenario,
        })),
      },
    });
    const spaces = [
      { id: "default", name: "Личное", icon: "house", color: "blue", provider: "work", permissionMode: "full-access" },
      { id: "work", name: "Работа", icon: "briefcase", color: "green", provider: "work", permissionMode: "auto" },
    ];
    await settings({
      onboarding: { done: true },
      spaces,
      provider: "general",
      automaticAgent: false,
      agentPermissionDefault: "ask",
      uiLanguage: "ru",
      themeMode: "light",
    });
    await page.route("**/api/agent/models", (route) => {
      const { agent } = route.request().postDataJSON();
      if (agent.providers[0].id !== "work") return route.continue();
      return route.fulfill({
        json: {
          ok: true,
          models: ["test-model", "test-large"],
          defaultModel: "test-model",
          modelOptions: {
            "test-large": {
              displayName: "Large Model",
              defaultReasoningEffort: "medium",
              supportedReasoningEfforts: [{ reasoningEffort: "medium" }, { reasoningEffort: "high" }],
              serviceTiers: [{ id: "default", name: "Standard" }, { id: "fast", name: "Fast" }],
            },
          },
        },
      });
    });
    await page.goto(preview.url);
    const section = page.locator(".ws-scroll");
    const chatsHeader = section.locator('[data-section="chats"] .ws-list-heading-title');
    await chatsHeader.waitFor();
    const button = (parent, name) => parent.getByRole("button", { name, exact: true });
    const switcher = page.locator(".ws-space-switcher");
    const layout = await switcher.evaluate((node) => {
      const icon = node.querySelector(".brand-mark img").getBoundingClientRect();
      const label = node.querySelector(".truncate").getBoundingClientRect();
      return [icon.left - node.getBoundingClientRect().left, label.left - icon.right];
    });
    assert.ok(layout[0] >= 0 && layout[0] <= 12 && layout[1] > 0 && layout[1] <= 10, String(layout));
    const idle = await switcher.evaluate((node) => getComputedStyle(node).backgroundColor);
    await switcher.hover();
    assert.notEqual(await switcher.evaluate((node) => getComputedStyle(node).backgroundColor), idle);
    await page.mouse.move(350, 200);
    assert.equal(await switcher.evaluate((node) => getComputedStyle(node).backgroundColor), idle);
    let captured = false;
    const start = async (agent = "Test Agent") => {
      await button(section, "Новый чат без проекта").click();
      if (!captured) {
        await page.getByRole("menuitem", { name: "Work Agent", exact: true }).waitFor();
        await shot("00-agents");
        captured = true;
      }
      await page.getByRole("menuitem", { name: agent, exact: true }).click();
      const mark = page.locator(".chat-start .home-context-logo");
      await mark.waitFor();
      const tile = await mark.locator("img").boundingBox();
      assert.equal(tile.width, 28);
      assert.equal(tile.height, 28);
      assert.equal(await page.locator(".section-header [role=combobox]").count(), 0);
      assert.equal(await section.getByText("Новый чат", { exact: true }).count(), 0);
    };
    const editor = page.locator('[data-native-chat-prompt-editor][contenteditable="true"]:visible');
    const choose = async (name) => {
      await page.locator(".ws-space-switcher").click();
      await page.getByRole("menuitemradio", { name }).click();
      await page.getByRole("menu").waitFor({ state: "detached" });
    };
    const threads = async () => (await post("threads/list")).threads;
    const chat = () => section.locator(".projectless-row").first();
    const action = async (name) => {
      await chat().hover();
      await button(chat(), "Действия с чатом").click();
      await page.getByRole("menuitem", { name }).click();
    };
    const send = async (text) => {
      await editor.fill(text);
      const response = page.waitForResponse((res) => res.url().endsWith("/api/thread/send"));
      await editor.press("Enter");
      const res = await response;
      assert.ok(res.ok(), await res.text());
      const snap = await res.json();
      try {
        await page.locator('[data-chat-thread="' + snap.thread.id + '"] [data-native-chat-working="false"]').waitFor();
      } catch (error) {
        const saved = await post("chat/read", { id: snap.thread.id });
        console.error(
          "Backend chat",
          saved.thread.status,
          saved.seq,
          saved.items.map((item) => item.kind),
        );
        throw error;
      }
      return snap.thread;
    };
    await start();
    await editor.waitFor();
    await editor.fill("План выпуска");
    await choose("Работа");
    assert.equal(await editor.innerText(), "План выпуска");
    await page.reload();
    await page.waitForFunction(
      () => document.querySelector("[data-native-chat-prompt-editor]")?.innerText === "План выпуска",
    );
    await start();
    assert.equal((await threads()).length, 0);
    assert.deepEqual(await post("projects/list"), []);
    await shot("01-new");
    await page.route(
      "**/api/thread/send",
      async (route) => {
        const response = await route.fetch();
        await page.waitForFunction(
          () =>
            document.querySelector(".projectless-row")?.textContent.includes("План выпуска") &&
            document.querySelector('.projectless-row [data-state="unread"]'),
        );
        await route.fulfill({ response });
      },
      { times: 1 },
    );
    const first = await send("План выпуска");
    assert.equal(first.repo, "");
    assert.equal(first.workspaceId, undefined);
    assert.equal(first.provider, "general");
    assert.equal(first.settings.mode, "ask");
    await page
      .getByText(/Для пилота выберите/)
      .first()
      .waitFor();
    await choose("Личное");
    assert.ok(page.url().endsWith("#screen=projectless&thread=" + first.id));
    await chat().getByText("План выпуска").waitFor();
    const header = page.locator(".section-header");
    assert.equal(await button(header, "Новый чат без проекта").count(), 0);
    assert.equal(await button(header, "Действия с чатом").count(), 0);
    await button(header, "Закрыть вкладку").click();
    await page.waitForURL("**/#/welcome");
    await page.getByText("Начните чат или добавьте проект.", { exact: true }).waitFor();
    assert.ok((await threads()).some((thread) => thread.id === first.id));
    await chat().getByText("План выпуска").click();
    await page.waitForURL("**/#screen=projectless&thread=" + first.id);
    const rowActions = button(chat(), "Действия с чатом");
    await rowActions.click();
    await page.getByRole("menuitem", { name: "Переименовать чат" }).waitFor();
    assert.equal(await page.getByRole("menuitem", { name: "Открыть папку чата" }).count(), 0);
    await shot("01-sidebar-menu");
    await page.keyboard.press("Escape");
    const day = section.getByRole("heading", { name: "Сегодня" });
    const headingBottom = await day.evaluate((node) => {
      const text = document.createRange();
      text.selectNodeContents(node);
      return text.getBoundingClientRect().bottom;
    });
    const selected = await chat().boundingBox();
    assert.ok(selected.y - headingBottom >= 5);
    await action("Переименовать чат");
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("textbox").fill("План релиза");
    await dialog.getByRole("textbox").press("Enter");
    await chat().getByText("План релиза").waitFor();
    await start();
    await editor.fill("Черновик");
    await button(section, "Поиск по чатам").click();
    const search = section.getByRole("textbox");
    await search.fill("несуществующий");
    await section.getByText("Нет результатов").waitFor();
    await search.fill("пилота");
    await section.locator("mark").waitFor();
    await shot("02-search");
    await chat().getByText("План релиза").click();
    await page
      .getByText(/Для пилота выберите/)
      .last()
      .waitFor();
    await search.press("Escape");
    await start();
    assert.equal(await editor.innerText(), "Черновик");
    await start("Work Agent");
    assert.equal(await editor.innerText(), "Черновик");
    await button(section, "Новый чат без проекта").click();
    const chooseModel = page.getByRole("menuitem", { name: "Выбрать модель Work Agent", exact: true });
    await chooseModel.click();
    const picker = page.locator('[data-slot="dropdown-menu-sub-content"]');
    await picker.getByRole("textbox").fill("Large");
    await button(picker, "Large Model").click();
    await picker.getByRole("radio", { name: "Высокая" }).click();
    await button(picker, "Быстрый").click();
    assert.equal(await picker.getByText("Запустить терминал").count(), 0);
    await shot("02-model");
    await button(picker, "Запустить чат").click();
    await picker.waitFor({ state: "hidden" });
    assert.equal(await editor.innerText(), "Черновик");
    assert.equal((await threads()).length, 1);
    await page.reload();
    await page.locator(".chat-start").getByText("Large Model", { exact: true }).waitFor();
    assert.equal(await editor.innerText(), "Черновик");
    await button(section, "Новый чат без проекта").click();
    await chooseModel.press("ArrowRight");
    await button(picker, "Large Model").waitFor();
    assert.equal(await button(picker, "Large Model").getAttribute("aria-current"), "true");
    assert.equal(await button(picker, "Быстрый").getAttribute("aria-pressed"), "true");
    await picker.getByRole("radio", { name: "Высокая", checked: true }).waitFor();
    await button(picker, "Запустить чат").click();
    await picker.waitFor({ state: "hidden" });
    const request = page.waitForRequest("**/api/thread/send");
    const second = await send("Второй разговор");
    const sent = (await request).postDataJSON();
    assert.equal(sent.model, "test-large");
    assert.equal(sent.settings.effort, "high");
    assert.equal(sent.settings.serviceTier, "fast");
    assert.equal(second.provider, "work");
    assert.equal(second.settings.mode, "ask");
    assert.notEqual(first.id, second.id);
    await page.keyboard.press("ControlOrMeta+J");
    await dialog.getByRole("combobox").fill("План релиза");
    const result = page.getByRole("option").filter({ hasText: "Без проекта" }).first();
    await result.click();
    await page.waitForURL("**/#screen=projectless&thread=" + first.id);
    const again = await send("Следующий шаг");
    assert.equal(first.id, again.id);
    await chatsHeader.click();
    assert.equal(await section.locator(".projectless-row").count(), 0);
    await section.locator(".ws-projects-heading").waitFor();
    await chatsHeader.click();
    await page.reload();
    await page.getByText("Следующий шаг", { exact: true }).first().waitFor();
    await section.locator(".projectless-row").nth(1).waitFor();
    assert.equal(await section.locator(".projectless-row").count(), 2);
    const rows = await section.locator(".projectless-row").evaluateAll((nodes) =>
      nodes.map((node) => node.getBoundingClientRect()));
    assert.ok(rows[1].top - rows[0].bottom >= 2);
    const inspectRow = (row) => row.evaluate((node) => {
      const age = node.querySelector("time");
      const actions = node.querySelector(".projectless-actions");
      const label = node.querySelector(".truncate").getBoundingClientRect();
      const text = age.getBoundingClientRect();
      return {
        position: [label.x, label.width, text.x, text.width, node.offsetHeight],
        time: getComputedStyle(age).visibility,
        opacity: getComputedStyle(actions).opacity,
        right: node.getBoundingClientRect().right - text.right,
      };
    });
    for (const row of [chat(), section.locator(".projectless-row").last()]) {
      await page.mouse.move(350, 200);
      const idle = await inspectRow(row);
      assert.equal(idle.time, "visible");
      assert.equal(idle.opacity, "0");
      assert.equal(idle.right, 8);
      await row.hover();
      const hovered = await inspectRow(row);
      assert.equal(hovered.time, "hidden");
      assert.equal(hovered.opacity, "1");
      assert.deepEqual(hovered.position, idle.position);
      if (await row.getAttribute("data-current")) await shot("03-hover");
      await button(row, "Действия с чатом").click();
      await page.getByRole("menuitem", { name: "Переименовать чат" }).waitFor();
      await page.mouse.move(350, 200);
      assert.equal((await inspectRow(row)).opacity, "1");
      await page.keyboard.press("Escape");
      await page.getByRole("menu").waitFor({ state: "detached" });
      await row.locator("time").waitFor();
      assert.deepEqual(await inspectRow(row), idle);
      await row.locator("button:first-child:focus").waitFor();
      await page.keyboard.press(process.env.REVIEW_BROWSER === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab");
      await row.locator(".projectless-actions:focus-visible").waitFor();
      assert.deepEqual(await inspectRow(row), hovered);
      await row.locator("button").first().focus();
      assert.deepEqual(await inspectRow(row), idle);
    }
    const root = path.join(preview.dir, "Atlas");
    await fs.mkdir(root);
    await fs.writeFile(path.join(root, "README.md"), "# Atlas\n");
    const project = await post("project/add", { path: root });
    const [ws] = await post("workspaces/list", { projectId: project.id });
    await post("chat/create", { workspaceId: ws.id, provider: "work", title: "Только в проекте" });
    await page.reload();
    await chat().getByText("План релиза").waitFor();
    assert.equal(await section.locator(".projectless-row").getByText("Только в проекте").count(), 0);
    await shot("03-conversation");
    await button(header, "Закрыть вкладку").click();
    await page.waitForURL("**/#/welcome");
    await page.locator(".chat-start .home-context-trigger").filter({ hasText: "Atlas" }).waitFor();
    await page.locator(".right-sidebar").getByRole("button", { name: "README.md", exact: true }).waitFor();
    await shot("03-home");
    await section.locator(".projectless-row").getByText("План релиза").click();
    await page.waitForURL("**/#screen=projectless&thread=" + first.id);
    const scratch = path.join(
      preview.state,
      "chat-scratch",
      require("node:crypto").createHash("sha256").update(first.id).digest("hex").slice(0, 32),
    );
    await fs.writeFile(path.join(scratch, "release.md"), "plan");
    await action("Продолжить в проекте…");
    await dialog.getByRole("combobox").click();
    await page.getByRole("option", { name: /Atlas/ }).click();
    const file = dialog.getByRole("checkbox");
    assert.equal(await file.isChecked(), false);
    await file.click();
    await shot("04-copy");
    await button(dialog, "Продолжить").click();
    await page.waitForURL(/screen=workspaces&ws=/);
    await page.getByText("Следующий шаг", { exact: true }).first().waitFor();
    assert.equal(await fs.readFile(path.join(root, "release.md"), "utf8"), "plan");
    const copied = (await threads()).find((t) => t.title === "План релиза" && t.workspaceId === ws.id);
    assert.ok(copied && copied.id !== first.id);
    await section.locator(".ws-projects-heading").waitFor();
    await section.locator(".projectless-row").getByText("План релиза").click();
    await settings({ spaces: spaces.slice(0, 1), themeMode: "dark" });
    await page.evaluate(() => localStorage.setItem("hk-sidebar-w", "220"));
    await page.reload();
    await page.getByText("Следующий шаг", { exact: true }).first().waitFor();
    assert.equal(await section.locator(".projectless-row").count(), 2);
    await shot("05-dark");
    const footer = page.locator(".ws-nav");
    const inbox = button(footer, "Входящие");
    const config = button(footer, "Настройки");
    const left = await inbox.boundingBox();
    const right = await config.boundingBox();
    assert.equal(left.y, right.y);
    assert.ok(Math.abs(left.width - right.width) < 1 && left.x + left.width < right.x);
    await config.click();
    await page.locator(".settings-dialog").waitFor();
    await page.keyboard.press("Escape");
    await page.locator(".settings-dialog").waitFor({ state: "detached" });
    await button(footer, "Входящие").click();
    const feed = page.locator(".inbox-screen .inbox-feed");
    await feed.waitFor();
    const event = feed.getByRole("listitem").filter({ hasText: "Второй разговор" }).first();
    assert.match(await event.innerText(), /Без проекта/);
    assert.doesNotMatch(await event.innerText(), /Личное|Работа/);
    await event.locator(".inbox-row").click();
    await button(page.locator(".inbox-preview"), "Открыть чат").click();
    await page.waitForURL("**/#screen=projectless&thread=" + second.id);
    await button(header, "Закрыть вкладку").click();
    await page.waitForURL("**/#/welcome");
    await page.locator(".chat-start .home-context").waitFor();
    await feed.waitFor({ state: "hidden" });
    await section.locator(".projectless-row").getByText("План релиза").click();
    await action("Удалить чат");
    await button(dialog, "Удалить чат").click();
    await page.waitForFunction(() => document.querySelectorAll(".projectless-row").length === 1);
    assert.equal(
      (await threads()).some((t) => t.id === first.id),
      false,
    );
    assert.equal(
      (await threads()).some((t) => t.id === copied.id),
      true,
    );
    execFileSync("sqlite3", [path.join(preview.state, "tovvu.db")], {
      input: `.timeout 5000
        WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<500)
        INSERT INTO threads (id,repo,title,provider,model,created_at,updated_at)
        SELECT printf('history-%04d',i),'',printf('History %04d',i),'general','test-model',
        '2025-01-01T10:00:00Z','2025-01-01T10:00:00Z' FROM n;`,
    });
    await page.reload();
    await section.getByText("History 0001").waitFor();
    assert.equal(await section.locator(".projectless-row").count(), 2);
    const firstChat = await chat().locator("button").first().innerText();
    const more = section.locator('[data-row="chats-more"] button');
    assert.equal(await more.getAttribute("aria-expanded"), "false");
    await more.click();
    const list = section;
    await list.evaluate((node) => {
      node.scrollTop = node.scrollHeight;
    });
    await section.getByText("History 0500").waitFor();
    assert.ok((await section.locator(".projectless-row").count()) < 40);
    await section.getByText("History 0500").click();
    await page.waitForURL("**/#screen=projectless&thread=history-0500");
    await more.scrollIntoViewIfNeeded();
    assert.equal(await more.getAttribute("aria-expanded"), "true");
    assert.equal(await more.innerText(), "Свернуть");
    await shot("06-collapse");
    await more.press("Enter");
    await section.locator('[data-row="chats-more"] button[aria-expanded=false]').waitFor();
    assert.equal(await chat().locator("button").first().innerText(), firstChat);
    assert.equal(await section.locator(".projectless-row").count(), 2);
    await section.getByText("History 0500").waitFor();
    await shot("06-condensed");
    await page.reload();
    await section.getByText("History 0500").waitFor();
    await shot("06-history");
    await button(section, "Поиск по чатам").click();
    await search.fill("History 0487");
    await section.getByText("History 0487").waitFor();
    assert.equal(await section.locator(".projectless-row").count(), 1);
    await search.press("Enter");
    await page.waitForURL("**/#screen=projectless&thread=history-0487");
    await search.press("Escape");
    await section.getByText("History 0487").waitFor();
    await page.keyboard.press("ControlOrMeta+n");
    await page.waitForURL("**/#screen=projectless");
    await editor.fill("Сохранить при закрытии");
    await page.keyboard.press("ControlOrMeta+w");
    await page.waitForURL("**/#/welcome");
    await page.locator(".chat-start .home-context").waitFor();
    await start("Work Agent");
    assert.equal(await editor.innerText(), "Сохранить при закрытии");
    assert.deepEqual(errors, []);
    console.log("Projectless chat, history, transfer, spaces and sidebar footer passed");
  } catch (e) {
    await shot("failure");
    console.error(errors, page?.url(), (await page?.locator("body").innerText())?.slice(0, 1200));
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
