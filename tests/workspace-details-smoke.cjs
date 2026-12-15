const assert = require("node:assert/strict");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-workspace-details-", process.env, { fixture: "demo" });
  let browser;
  try {
    browser = await (process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium).launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: "en-US", reducedMotion: "reduce" });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const post = async (route, data = {}) => {
      const response = await page.request.post(preview.url + "/api/" + route, { data });
      assert.equal(response.status(), 200, await response.text());
      return response.json();
    };
    await post("settings/set", { patch: {
      onboarding: { done: true },
      uiLanguage: "en",
      workspaceBoardStatuses: [
        { id: "qa", label: "QA verified", icon: "dot", color: "green" },
        { id: "todo", label: "Todo", icon: "circle", color: "neutral", hidden: true },
      ],
    } });
    await post("workspace/update", { id: "pagination", patch: { linkedItems: [
      { provider: "Linear", type: "issue", number: 42, identifier: "ATL-42", title: "Paginate search results" },
      { provider: "GitHub", type: "pull", number: 19, identifier: "PR-19", title: "Improve search speed" },
    ] } });
    const { screens } = await import("./lib/screens.mjs");
    await page.goto(preview.url + screens.main.route);
    await page.locator("[data-native-chat-prompt-editor]:visible").waitFor();
    const open = async () => {
      await page.getByRole("button", { name: "Workspace actions" }).click();
      await page.getByRole("menuitem", { name: "Edit Details…", exact: true }).click();
      return page.getByRole("dialog", { name: "Edit Workspace Details", exact: true });
    };
    const dialog = await open();
    const name = dialog.getByLabel("Name", { exact: true });
    await name.fill("   ");
    assert.equal(await dialog.getByRole("button", { name: "Save", exact: true }).isDisabled(), true);
    await name.fill("Pagination details");
    const emojiButton = dialog.getByRole("button", { name: "Choose emoji", exact: true });
    await emojiButton.click();
    const picker = page.getByRole("dialog", { name: "Choose emoji" });
    await picker.waitFor();
    const search = page.locator("[data-epr-part=search-input]");
    await search.waitFor();
    assert.equal(await search.evaluate((node) => document.activeElement === node), true);
    const viewport = picker.locator("[data-epr-part=viewport]");
    await viewport.hover();
    await page.mouse.wheel(0, 360);
    await page.waitForFunction(() => document.querySelector("[data-epr-part=viewport]")?.scrollTop > 0, null, { timeout: 3000 });
    await page.keyboard.press("Escape");
    await picker.waitFor({ state: "detached" });
    assert.equal(await name.inputValue(), "Pagination details");
    await emojiButton.click();
    await search.fill("rocket");
    const rocket = page.getByRole("gridcell", { name: /^(rocket|ракета)$/i });
    await rocket.click();
    await picker.waitFor({ state: "detached" });
    assert.equal(await emojiButton.textContent(), "🚀");
    const comment = dialog.getByLabel("Comment", { exact: true });
    await comment.fill("Details persisted from the dialog");
    await dialog.getByRole("combobox", { name: "Workspace status", exact: true }).click();
    await page.getByRole("option", { name: "QA verified", exact: true }).waitFor();
    assert.equal(await page.getByRole("option", { name: "Todo", exact: true }).count(), 0);
    await page.getByRole("option", { name: "In review", exact: true }).click();
    await dialog.getByRole("button", { name: "Remove Improve search speed", exact: true }).click();
    const save = dialog.getByRole("button", { name: "Save", exact: true });
    await page.route("**/api/workspace/update", (route) =>
      route.fulfill({ status: 500, json: { error: "Update failed" } }), { times: 1 });
    await save.click();
    await dialog.getByRole("alert").getByText("Update failed").waitFor();
    assert.equal(await name.inputValue(), "Pagination details");
    await name.press("Enter");
    await dialog.waitFor({ state: "detached" });
    let workspace = (await post("workspaces/list", { projectId: "atlas" })).find((item) => item.id === "pagination");
    assert.equal(workspace.displayName, "🚀 Pagination details");
    assert.equal(workspace.comment, "Details persisted from the dialog");
    assert.equal(workspace.workspaceStatus, "in-review");
    assert.deepEqual(workspace.linkedItems.map((item) => item.identifier), ["ATL-42"]);
    const sessionRow = page.locator('.ws-session:has([data-sidebar-chat="search"])');
    const session = sessionRow.locator('[data-sidebar-chat="search"]');
    await session.getByText("🚀", { exact: true }).waitFor();
    assert.equal(await page.locator('[data-workspace-card="pagination"] .ws-chat-branch').innerText(), "pagination");
    await open();
    assert.equal(await name.inputValue(), "Pagination details");
    assert.equal(await emojiButton.textContent(), "🚀");
    await name.fill("Discard this change");
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    await post("settings/set", { patch: { uiLanguage: "ru" } });
    await page.reload();
    await page.locator("[data-native-chat-prompt-editor]:visible").waitFor();
    await session.getByText("🚀", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Действия с рабочим пространством" }).click();
    await page.getByRole("menuitem", { name: "Изменить сведения…", exact: true }).click();
    const russian = page.getByRole("dialog", { name: "Изменить сведения о рабочем пространстве", exact: true });
    assert.equal(await russian.getByLabel("Имя", { exact: true }).inputValue(), "Pagination details");
    await russian.getByRole("combobox").getByText("На проверке").waitFor();
    await russian.getByRole("button", { name: "Выберите эмодзи", exact: true }).click();
    await page.getByLabel("Поиск эмодзи", { exact: true }).fill("ракета");
    await rocket.waitFor();
    await page.getByRole("button", { name: "Удалить эмодзи", exact: true }).click();
    const [request] = await Promise.all([
      page.waitForRequest((req) => req.url().endsWith("/api/workspace/update")),
      russian.getByRole("button", { name: "Сохранить", exact: true }).click(),
    ]);
    assert.deepEqual(request.postDataJSON().patch, { displayName: "Pagination details" });
    await russian.waitFor({ state: "detached" });
    await session.getByText("🚀", { exact: true }).waitFor({ state: "detached" });
    await session.waitFor();
    workspace = (await post("workspaces/list", { projectId: "atlas" })).find((item) => item.id === "pagination");
    assert.equal(workspace.displayName, "Pagination details");
    const menuItem = (name) => page.getByRole("menuitem", { name, exact: true });
    const contextMenu = async () => {
      await session.click({ button: "right" });
      await menuItem("Закрыть сессию").waitFor();
    };
    await page.route("**/api/system/open-in-targets", route => route.fulfill({ json: ["terminal"] }));
    await page.route("**/api/system/open-in", route =>
      route.fulfill({ status: 400, json: { error: "exit status 1" } }));
    await contextMenu();
    assert.deepEqual(await page.locator(".ws-context-menu [data-slot=context-menu-label]").allTextContents(),
      ["Чат", "Рабочее пространство", "Проект"]);
    await menuItem("Открепить все чаты пространства").waitFor();
    await menuItem("Копировать").hover();
    await menuItem("Путь к папке").waitFor();
    await menuItem("Открыть в").hover();
    await menuItem("Терминал").waitFor();
    assert.deepEqual(await page.locator("[data-slot=context-menu-sub-content] [role=menuitem]").allTextContents(), ["Терминал"]);
    await menuItem("Терминал").click();
    await page.getByText(/Не удалось открыть папку в приложении «Терминал»/).first().waitFor();
    assert.equal(await page.getByText(/exit status/).count(), 0);

    const editor = page.locator("[data-native-chat-prompt-editor]:visible");
    await editor.fill("Продолжить после пробуждения");
    await contextMenu();
    await menuItem("Сон").hover();
    await menuItem("Это рабочее пространство").click();
    const wake = page.getByRole("button", { name: "Пробудить", exact: true });
    await wake.waitFor();
    assert.equal(await editor.count(), 0);
    await wake.click();
    await page.locator("[data-native-chat-prompt-editor]:focus").waitFor();
    assert.equal(await editor.innerText(), "Продолжить после пробуждения");
    assert.equal((await post("workspaces/list")).find(item => item.id === "pagination").isSleeping, false);
    assert.deepEqual(errors, [], errors.join("\n"));
    console.log("PASS: workspace details validation, emoji picker dismissal/search/selection, status, linked work, persistence, cancel, Russian menu sections, application filtering and draft restoration after sleep.");
  } finally {
    if (browser) await browser.close();
    await preview.close();
  }
}

smoke().catch((error) => { console.error(error); process.exitCode = 1; });
