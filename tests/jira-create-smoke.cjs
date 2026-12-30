const assert = require("node:assert/strict");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { connectSpaces } = require("./lib/task-navigation.cjs");

async function run() {
  const preview = await startTempPreview("soviff-jira-create-", process.env, { fixture: "demo" });
  let browser;
  try {
    browser = await (process.env.WEBKIT ? webkit : chromium).launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const shot = (name) => process.env.SHOTS && page.screenshot({ path: process.env.SHOTS + "/" + name + ".png", animations: "disabled" });
    const save = (patch) => page.request.post(preview.url + "/api/settings/set", { data: { patch } });
    await connectSpaces(preview.url, { Jira: "test" });
    await save({ uiLanguage: "ru", themeMode: "dark", onboarding: { done: true } });
    const projects = [{ id: "100", key: "SOGL", name: "Approvals" }, { id: "200", key: "APP", name: "Atlas" }];
    const status = (name, categoryKey) => ({ id: name, name, categoryKey });
    const issue = (number, title, state, extra = {}) => ({
      key: "APP-" + number, id: String(number), project: projects[1], siteId: "test", title, labels: [],
      url: "https://jira.example.test/browse/APP-" + number, issueType: { id: "bug", name: "Bug" }, status: state,
      priority: { id: "3", name: "Medium" }, assignee: { accountId: "kim", displayName: "Kim Novak" },
      createdAt: "2026-12-01", updatedAt: "2026-12-" + (10 + number % 10), ...extra,
    });
    const ready = status("Ready for development", "new");
    const review = status("Code review", "indeterminate");
    const issues = [
      issue(8483, "Services fail liveness probes during long migrations", ready, { priority: { id: "1", name: "Highest" } }),
      issue(3424, "Describe one-to-many relations in one direction in the object configuration without duplicating keys", ready, { assignee: undefined }),
      issue(9001, "Publish images", review, { issueType: { id: "task", name: "Task" } }),
    ];
    const subtask = issue(9002, "Update the pipeline", status("Testing", "indeterminate"), { issueType: { id: "sub", name: "Sub-task", subtask: true }, parent: { key: "APP-9001", title: "" } });
    const denied = "You do not have permission to create issues in this project. Choose another project or ask a Jira administrator for the “Create Issues” permission.";
    let typesFail = denied;
    let creatable = ["APP"];
    let created;
    const listed = [];
    await page.route("**/api/integrations/jira/status", (route) => route.fulfill({
      json: { connected: true, sites: [{ id: "test", displayName: "Jira", siteUrl: "https://jira.example.test" }] },
    }));
    await page.route("**/api/jira/**", (route) => {
      const method = route.request().url().split("/api/jira/")[1];
      const data = route.request().postDataJSON()?.jira ?? {};
      if (method === "issue-types") {
        if (typesFail && data.projectId === "100") return route.fulfill({ status: 400, json: { error: typesFail } });
        return route.fulfill({ json: [{ id: "3", name: "Task" }, { id: "1", name: "Bug" }] });
      }
      if (method === "create") {
        created = data.create;
        return route.fulfill({ json: created.title === "Refuse" ? { ok: false, error: "summary: Summary is too vague" } : { ok: true, key: "APP-9100" } });
      }
      if (method === "create-projects") return route.fulfill({ json: creatable });
      if (method === "boards") return route.fulfill({ json: [{ id: 7, name: "Atlas Kanban" }, { id: 8, name: "Support" }] });
      if (method === "issues") listed.push(data);
      if (method === "issues") return route.fulfill({ json: { issues: JSON.stringify(data).includes("parent in (") ? [] : [...issues, subtask], next: {} } });
      const replies = { projects, issue: issues[0], priorities: [{ id: "1", name: "Highest" }], users: [], "board/config": { id: 7, name: "Atlas Kanban", type: "kanban", columns: [{ name: "Ready", statusIds: ["new"] }], quickFilters: [], lanes: [], laneStrategy: "none" }, "board/issues": { issues: [], totals: [0], shown: [0], statuses: [] }, "board/times": {}, "board/totals": [0], worklogs: { worklogs: [], hoursPerDay: 8 } };
      return route.fulfill({ json: replies[method] ?? [] });
    });
    await page.goto(preview.url + "/#screen=tasks");
    await page.evaluate(() => localStorage.setItem("soviff.jira.viewMode", "list"));
    await page.getByText("Список", { exact: true }).click();
    const row = (key) => page.locator(`[data-issue-key="${key}"]`);
    await row("APP-9002").waitFor();
    assert.equal(await page.locator(".section-header").getByText("jira.example.test").count(), 0, "the account panel is gone");
    const sort = page.getByRole("button", { name: /^Сортировка: / });
    assert.equal(await sort.isVisible(), false, "a wide list sorts by its columns");
    await shot("list-wide");
    await row("APP-8483").click();
    await page.locator(".jira-panel").waitFor();
    await sort.waitFor();
    const check = async () => {
      const heights = await page.locator("[data-issue-key]").evaluateAll((rows) => rows.map((item) => item.offsetHeight));
      assert.deepEqual([...new Set(heights)], [34], "narrow rows are one line: " + heights);
      assert.equal(await row("APP-8483").getByText("Ready for development").filter({ visible: true }).count(), 0);
      assert.ok(await row("APP-9002").getByText("Testing", { exact: true }).filter({ visible: true }).count(), "a subtask shows its own status");
      assert.ok(await row("APP-8483").getByRole("img", { name: "Highest" }).filter({ visible: true }).count());
      assert.equal(await row("APP-9001").getByRole("img", { name: "Medium" }).filter({ visible: true }).count(), 0);
      const right = await page.locator("[data-issue-key] .jira-avatar").evaluateAll((items) => items.filter((item) => item.offsetWidth).map((item) => Math.round(item.getBoundingClientRect().right)));
      assert.equal(new Set(right).size, 1, "avatars share an edge: " + right);
      assert.ok(await page.locator(".rail-page-scroll-region").first().evaluate((node) => node.scrollWidth <= node.clientWidth + 1));
    };
    await check();
    await page.mouse.move(5, 5);
    assert.equal(await row("APP-8483").getByRole("button", { name: "Запустить чат" }).evaluate((node) => getComputedStyle(node.parentElement).opacity), "0", "a clicked row keeps its priority visible");
    await shot("list-narrow-dark");
    await row("APP-3424").hover();
    await row("APP-3424").getByRole("button", { name: "Запустить чат" }).waitFor();
    await shot("list-narrow-hover");
    await sort.click();
    await page.getByRole("menuitemradio", { name: "Ключ", exact: true }).click();
    await page.getByRole("button", { name: "Сортировка: Ключ" }).waitFor();
    assert.deepEqual(await page.locator("[data-issue-key]").evaluateAll((rows) => rows.slice(0, 2).map((item) => item.dataset.issueKey)), ["APP-3424", "APP-8483"]);
    await page.getByRole("button", { name: "Сортировка: Ключ" }).click();
    await shot("list-sort-menu");
    await page.getByRole("menuitemradio", { name: "По убыванию" }).click();
    await page.waitForFunction(() => document.querySelector("[data-issue-key]")?.dataset.issueKey === "APP-8483");
    await save({ themeMode: "light" });
    await page.waitForFunction(() => !document.documentElement.classList.contains("dark"));
    await page.mouse.move(5, 5);
    await shot("list-narrow-light");
    await page.keyboard.press("Escape");
    await page.locator(".jira-panel").waitFor({ state: "detached" });
    await page.setViewportSize({ width: 700, height: 800 });
    await sort.waitFor();
    await check();
    await shot("list-window-narrow");
    await page.setViewportSize({ width: 1280, height: 860 });

    await page.getByRole("button", { name: "Новая задача Jira", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Создать задачу Jira" });
    const project = dialog.getByRole("button", { name: /^Проект: / });
    await dialog.getByRole("button", { name: "Проект: APP — Atlas" }).waitFor();
    await dialog.getByRole("combobox", { name: "Тип задачи" }).getByText("Task").waitFor();
    await project.click();
    assert.deepEqual(await page.getByRole("option").evaluateAll((rows) => rows.map((row) => row.innerText.split("\n")[0].trim())), ["APP"], "only projects with the create permission are listed");
    await shot("create-projects-light");
    await page.getByPlaceholder("Поиск проектов…").or(page.locator("[cmdk-input]")).first().fill("sogl");
    await page.getByText("Нет права создавать задачи").waitFor();
    await page.getByRole("option", { name: /SOGL/ }).click();
    const alert = dialog.getByRole("alert");
    await alert.getByText(/У вас нет права создавать задачи в этом проекте/).waitFor();
    assert.equal(await dialog.getByText(/Tracker returned|^Error:/).count(), 0);
    await shot("create-denied-light");
    typesFail = "";
    await alert.getByRole("button", { name: "Повторить" }).click();
    await alert.waitFor({ state: "detached" });
    await project.click();
    await page.getByRole("option", { name: /APP/ }).click();
    await dialog.getByRole("combobox", { name: "Тип задачи" }).getByText("Task").waitFor();
    const title = dialog.getByRole("textbox", { name: /^Название/ });
    await title.fill("Refuse");
    const submit = dialog.getByRole("button", { name: "Создать задачу", exact: true });
    await submit.click();
    await dialog.getByText("summary: Summary is too vague").waitFor();
    assert.equal(await title.inputValue(), "Refuse");
    await title.fill("Accept");
    await submit.click();
    await dialog.waitFor({ state: "detached" });
    assert.equal(created.projectId, "200");
    await page.getByText("Задача APP-9100 создана").waitFor();
    await page.getByRole("button", { name: "Новая задача Jira", exact: true }).click();
    await dialog.getByRole("button", { name: "Проект: APP — Atlas" }).waitFor();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    const options = () => page.getByRole("option").allInnerTexts();
    const projectScope = page.getByRole("button", { name: /^Проект Jira: / });
    const boardScope = page.getByRole("button", { name: /^Доска Jira: / });
    const box = async (item) => { const { x, y, height } = await item.boundingBox(); return { x, y, height }; };
    await projectScope.click();
    await page.getByRole("option", { name: "Все проекты Jira" }).waitFor();
    assert.equal((await options()).some((text) => /Atlas Kanban|Support/.test(text)), false, "the list offers projects only");
    await shot("scope-projects-light");
    await page.getByRole("option", { name: /APP/ }).click();
    await page.getByRole("button", { name: "Проект Jira: APP · Atlas" }).waitFor();
    for (let i = 0; i < 40 && listed.at(-1)?.projectKey !== "APP"; i++) await page.waitForTimeout(50);
    assert.equal(listed.at(-1).projectKey, "APP");
    const inList = await box(projectScope);
    await page.getByText("Доска", { exact: true }).click();
    const start = page.locator(".jira-start");
    await start.getByRole("option", { name: "Atlas Kanban" }).waitFor();
    assert.equal(await boardScope.count(), 0, "the first choice is made on the page");
    await shot("board-start-light");
    await save({ themeMode: "dark" });
    await page.waitForFunction(() => document.documentElement.classList.contains("dark"));
    await shot("board-start-dark");
    await start.getByPlaceholder("Поиск досок").fill("supp");
    await start.getByRole("option", { name: "Atlas Kanban" }).waitFor({ state: "detached" });
    await start.getByPlaceholder("Поиск досок").fill("");
    await start.getByRole("option", { name: "Atlas Kanban" }).click();
    await page.getByRole("button", { name: "Доска Jira: Atlas Kanban" }).waitFor();
    assert.deepEqual(await box(boardScope), inList, "the board and project pickers look the same");
    await boardScope.click();
    await page.getByRole("option", { name: "Support" }).waitFor();
    assert.deepEqual((await options()).map((text) => text.trim()), ["Atlas Kanban", "Support", "Без доски, по статусам"]);
    await shot("scope-boards-dark");
    await page.keyboard.press("Escape");
    await page.getByText("Список", { exact: true }).click();
    await page.getByRole("button", { name: "Проект Jira: APP · Atlas" }).waitFor();
    await page.reload();
    await page.getByRole("button", { name: "Проект Jira: APP · Atlas" }).waitFor();
    await page.getByText("Доска", { exact: true }).click();
    await page.getByRole("button", { name: "Доска Jira: Atlas Kanban" }).waitFor();
    assert.equal(await start.count(), 0, "a chosen board opens at once");
    await page.setViewportSize({ width: 700, height: 800 });
    await shot("board-header-narrow");
    await page.setViewportSize({ width: 1280, height: 860 });
    await save({ themeMode: "light" });
    await page.getByText("Моя работа", { exact: true }).click();
    await page.locator(".jira-work-bar").getByRole("button", { name: "Списать время", exact: true }).click();
    await page.getByRole("button", { name: /^Дата: / }).click();
    const calendar = page.getByRole("dialog", { name: "Дата", exact: true });
    await calendar.locator('[role="gridcell"] button:focus').waitFor();
    const month = new Date().toLocaleDateString("ru-RU", { month: "long", year: "numeric" });
    await calendar.getByRole("grid", { name: month }).waitFor();
    await shot("calendar-ru-light");
    await page.keyboard.press("Escape");
    await calendar.waitFor({ state: "detached" });
    assert.ok(await page.getByRole("button", { name: /^Дата: / }).isVisible(), "Escape closes only the calendar");
    assert.deepEqual(errors, []);
    console.log("Jira narrow list, sorting, creation errors and retry passed");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
