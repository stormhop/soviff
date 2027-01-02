const assert = require("node:assert/strict");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function run() {
  const preview = await startTempPreview("soviff-jira-work-", process.env, { fixture: "jira" });
  const shots = process.env.SHOTS;
  let browser;
  let page;
  try {
    browser = await (process.env.WEBKIT ? webkit : chromium).launch();
    page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const shot = (name) => shots && page.screenshot({ path: shots + "/" + name + ".png" });
    const call = async (route, data = {}) => (await page.request.post(preview.url + "/api/" + route, { data })).json();
    const issue = (key) => call("jira/issue", { jira: { key, siteId: "server:demo" } });
    const until = async (check, label) => {
      for (let i = 0; i < 60; i++) {
        if (await check()) return;
        await page.waitForTimeout(100);
      }
      assert.fail(label);
    };
    const jira = (await call("integrations/jira/status")).sites[0].siteUrl;
    await call("settings/set", { patch: { uiLanguage: "en", themeMode: "light" } });
    const undo = (message) => page.locator('[data-sonner-toast][data-front="true"]')
      .filter({ hasText: message }).getByRole("button", { name: "Undo", exact: true }).click();
    await page.goto(preview.url + "/#screen=tasks");

    await page.getByRole("option", { name: "Atlas Kanban", exact: true }).click();
    const card = (key) => page.locator(`.jira-card[data-issue="${key}"]`);
    await card("APP-9001").waitFor();
    const cardSurface = await card("APP-9001").evaluate(el => {
      const style = getComputedStyle(el);
      return [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth, style.backgroundColor];
    });
    assert.deepEqual(cardSurface.slice(0, 4), ["0px", "0px", "0px", "0px"]);
    assert.notEqual(cardSurface[4], "rgba(0, 0, 0, 0)");
    const checkColumns = async () => {
      const columns = await page.locator(".jira-board:not(.jira-board-skeleton) .jira-board-grid").evaluate(grid => {
        const board = grid.parentElement.getBoundingClientRect();
        const heads = [...grid.querySelectorAll(".jira-column-head")];
        const card = getComputedStyle(grid.querySelector(".jira-card")).backgroundColor;
        return [...grid.querySelectorAll(".jira-column")].map((column, i) => {
          const box = column.getBoundingClientRect();
          const head = heads[i].getBoundingClientRect();
          const style = getComputedStyle(column);
          return {
            x: box.x, width: box.width, headX: head.x, headWidth: head.width, y: box.y, headY: head.y,
            gap: board.bottom - box.bottom, radii: [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomLeftRadius, style.borderBottomRightRadius],
            surface: style.backgroundColor,
            header: getComputedStyle(heads[i]).backgroundColor, card,
          };
        });
      });
      assert.equal(columns.length, 6);
      for (const column of columns) {
        assert.equal(column.x, column.headX);
        assert.equal(column.y, column.headY);
        assert.equal(column.width, column.headWidth);
        assert.ok(column.gap <= 30, JSON.stringify(column));
        assert.deepEqual(column.radii, ["12px", "12px", "12px", "12px"]);
        assert.notEqual(column.surface, "rgba(0, 0, 0, 0)");
        assert.notEqual(column.surface, column.card);
        assert.equal(column.surface, column.header);
      }
    };
    await checkColumns();
    assert.deepEqual(await page.locator(".jira-lane").allInnerTexts().then((rows) => rows.map((row) => row.replace(/\s+/g, " ").trim())), ["Atlas App 10 issues", "Operations 1 issue"]);
    assert.equal(await page.locator('[data-issue="APP-9003"] .jira-avatar').innerText(), "KN");
    const widths = await page.locator(".jira-column-head").evaluateAll((heads) => heads.map((head) => head.offsetWidth));
    assert.equal(widths.length, 6);
    assert.ok(Math.max(...widths) - Math.min(...widths) <= 1, "equal columns: " + widths);
    await page.getByRole("button", { name: "Morgan", exact: true }).click();
    await card("APP-9001").waitFor({ state: "detached" });
    await page.locator(".jira-column-head small", { hasText: "3 of 4" }).waitFor();
    await shot("board");

    const drag = async (key, zoneName) => {
      await card(key).scrollIntoViewIfNeeded();
      const from = await card(key).boundingBox();
      await page.mouse.move(from.x + 90, from.y + 30);
      await page.mouse.down();
      await page.mouse.move(from.x + 110, from.y + 45, { steps: 4 });
      const zone = page.locator(".jira-zone", { hasText: zoneName });
      await zone.waitFor();
      const to = await zone.boundingBox();
      await page.mouse.move(to.x + to.width / 2, to.y + Math.min(20, to.height / 2), { steps: 6 });
      await page.locator('.jira-zone[data-over="true"]', { hasText: zoneName }).waitFor();
      await page.mouse.move(to.x + to.width / 2 + 3, to.y + Math.min(20, to.height / 2) + 2, { steps: 2 });
      await shot("drag-" + key);
      await page.mouse.up();
    };
    await drag("APP-5448", "In development");
    await page.getByText("APP-5448 moved to In development").waitFor();
    assert.equal((await issue("APP-5448")).status.name, "In development");
    await undo("APP-5448 moved to In development");
    await page.getByText("Jira does not allow moving this issue back.").waitFor();
    assert.equal((await issue("APP-5448")).status.name, "In development");
    await drag("APP-9325", "In development");
    await page.getByText("APP-9325 moved to In development").waitFor();
    assert.equal(await card("APP-9325").evaluate((element) => element.closest(".jira-cell").getAttribute("aria-label")), "Atlas App · In progress");
    assert.equal(await page.locator(".jira-column-head", { hasText: "Backlog" }).count(), 0);
    assert.equal(await page.locator('[data-issue="APP-2100"]').count(), 0);
    const face = card("APP-9325").locator(".jira-avatar img");
    await until(async () => face.evaluate((image) => image.complete && image.naturalWidth > 0), "Jira avatar");
    await drag("APP-5448", "To do");
    await until(async () => (await issue("APP-5448")).status.name === "To do", "moved to To do");
    await undo("APP-5448 moved to To do");
    await until(async () => (await issue("APP-5448")).status.name === "In development", "undo");

    const order = () => page.locator('.jira-cell[aria-label="Atlas App · To do"] .jira-card').evaluateAll((cards) => cards.map((item) => item.dataset.issue));
    await until(async () => !(await order()).includes("APP-5448"), "board after undo");
    assert.deepEqual(await order(), ["APP-3424", "APP-3743", "APP-8483"]);
    const from = await card("APP-8483").boundingBox();
    const above = await card("APP-3424").boundingBox();
    await page.mouse.move(from.x + 90, from.y + 30);
    await page.mouse.down();
    await page.mouse.move(from.x + 95, from.y - 10, { steps: 4 });
    await page.locator(".jira-zone").first().waitFor();
    let nudge = 0;
    await until(async () => {
      await page.mouse.move(above.x + 95 + (nudge++ % 3), above.y + 12, { steps: 3 });
      return page.locator('.jira-card[data-issue="APP-3424"][data-before]').count();
    }, "place in the column");
    await page.mouse.move(above.x + 97, above.y + 10, { steps: 2 });
    await page.mouse.up();
    await until(async () => (await order()).join() === "APP-8483,APP-3424,APP-3743", "ranked within the column");

    await fetch(jira + "/fail?next=1");
    await drag("APP-3743", "Grooming");
    await page.getByText(/APP-3743 stays in To do\. Jira is unavailable/).waitFor();
    assert.equal(await card("APP-3743").evaluate((element) => element.closest(".jira-cell").getAttribute("aria-label")), "Atlas App · To do");

    await card("APP-4120").click();
    const panel = page.getByRole("complementary", { name: "Jira issue" });
    await panel.getByRole("heading", { name: "Goal:" }).waitFor();
    const covered = async () => (await card("APP-4120").boundingBox()).x + (await card("APP-4120").boundingBox()).width - (await panel.boundingBox()).x;
    assert.ok(await covered() <= 1, "selected card stays visible beside the panel");
    assert.equal(await panel.locator("code", { hasText: "stateInfo" }).count(), 1);
    await panel.getByText("Comments", { exact: false }).first().click();
    await panel.getByText("deprecated", { exact: true }).waitFor();
    await panel.getByLabel("Comment", { exact: true }).fill("Ready for review");
    await panel.getByRole("button", { name: "Comment", exact: true }).click();
    await panel.getByText("Ready for review", { exact: true }).waitFor();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await panel.waitFor({ state: "detached" });

    await page.getByRole("button", { name: "Open APP-4120", exact: true }).click();
    const full = page.locator(".jira-page-body");
    await full.getByRole("heading", { name: /Replace withState/ }).waitFor();
    assert.equal(await full.getByRole("button", { name: "Log time", exact: true }).count(), 1);
    const comments = full.getByRole("region", { name: "Comments", exact: true });
    assert.equal(await comments.evaluate((element) => getComputedStyle(element).borderTopWidth), "0px");
    await until(async () => (await comments.getByRole("article").count()) === 2, "both comments on the page");
    assert.equal(await comments.getByRole("article").first().evaluate((element) => getComputedStyle(element).borderTopWidth), "0px");
    assert.notEqual(await comments.getByRole("article").first().evaluate(element => getComputedStyle(element).backgroundColor), "rgba(0, 0, 0, 0)");
    await shot("page");
    await full.getByRole("button", { name: "Assign", exact: true }).click();
    await page.getByRole("button", { name: /Sam Rivera/ }).last().click();
    await until(async () => (await issue("APP-4120")).assignee.accountId === "sam", "assignee");
    await full.getByRole("button", { name: "Assign", exact: true }).click();
    await page.getByRole("button", { name: /Alex Morgan/ }).last().click();
    await until(async () => (await issue("APP-4120")).assignee.accountId === "alex", "assignee back");
    await full.getByRole("button", { name: "Edit", exact: true }).click();
    const fields = page.getByRole("dialog", { name: /Edit all fields/ });
    await fields.getByLabel("Summary", { exact: true }).fill("table-data | Replace withState");
    await fields.getByRole("button", { name: /Save changes/ }).click();
    await full.getByRole("heading", { name: "table-data | Replace withState", exact: true }).waitFor();

    const initialTime = await page.getByRole("button", { name: /Today .* of 8h/ }).innerText();
    assert.match(initialTime.trim(), /^Today (30m|0h) of 8h$/);
    await full.getByRole("button", { name: "Log time", exact: true }).first().click();
    const work = page.getByRole("dialog", { name: "Work" });
    assert.match(await work.getByRole("combobox", { name: "Issue" }).inputValue(), /^APP-4120/);
    await work.getByRole("button", { name: "Log time", exact: true }).click();
    await work.getByText("Enter time such as 1h 30m").waitFor();
    await work.getByLabel("Time spent", { exact: true }).fill("1h 30m");
    await until(async () => (await work.getByLabel("Time remaining").inputValue()) === "1d 6h 30m", "remaining estimate");
    await work.getByRole("button", { name: "Log time", exact: true }).click();
    await work.waitFor({ state: "detached" });
    await until(async () => (await issue("APP-4120")).remainingEstimateSeconds === 52200, "estimate in Jira");
    await full.getByText("1d 6h 30m").waitFor();
    await page.getByRole("button", { name: initialTime.includes("30m") ? "Today 2h of 8h" : "Today 1h 30m of 8h", exact: true }).waitFor();

    await full.getByRole("button", { name: "Start chat", exact: true }).click();
    const start = page.getByRole("dialog", { name: "New chat for APP-4120" });
    assert.equal(await start.locator('input[type="radio"]').count(), 0);
    await start.getByRole("button", { name: /^Repository/ }).click();
    const repositories = page.getByRole("listbox", { name: "Repository" });
    assert.ok(await repositories.getByRole("option").count() > 1);
    await page.waitForTimeout(300);
    await shot("start-chat-repositories");
    await page.getByRole("combobox", { name: "Search repositories" }).fill("beac");
    assert.equal(await repositories.getByRole("option").count(), 1);
    await page.keyboard.press("Enter");
    await repositories.waitFor({ state: "detached" });
    await start.getByRole("button", { name: "Repository: Beacon", exact: true }).waitFor();
    await start.getByRole("button", { name: "What the agent will see" }).click();
    const context = await start.locator(".jira-context").innerText();
    for (const part of ["# APP-4120", "`withState`", "Epic: APP-1 Refactoring", "Ready for review"]) assert.ok(context.includes(part), part);
    await start.getByLabel("Epic", { exact: true }).click();
    await until(async () => !(await start.locator(".jira-context").innerText()).includes("Epic:"), "epic removed");
    await start.getByRole("combobox", { name: "Issue status" }).click();
    await page.getByRole("option", { name: "Code review" }).click();
    await shot("start-chat");
    await start.getByRole("button", { name: "Start chat", exact: true }).click();
    const bar = page.getByRole("group", { name: "Linked Jira issue" });
    await bar.waitFor();
    await until(async () => (await issue("APP-4120")).status.name === "Code review", "status from the chat dialog");
    const threads = (await call("threads/list")).threads.filter((thread) => thread.issue?.key === "APP-4120");
    assert.equal(threads.length, 1);
    const workspace = (await call("workspaces/list")).find((item) => item.id === threads[0].workspaceId);
    assert.ok(workspace.isMain && workspace.path.endsWith("Beacon"), workspace.path);
    let message;
    await until(async () => {
      message = (await call("thread/get", { id: threads[0].id })).items?.find((item) => item.kind === "user_message");
      return message;
    }, "sent message");
    assert.ok(JSON.stringify(message).includes("APP-4120") && JSON.stringify(message).includes("withActions"));
    await page.waitForTimeout(500);
    await shot("chat");
    await bar.getByRole("button", { name: /Change status/ }).click();
    await page.getByRole("menuitem", { name: "Ready for testing" }).click();
    await until(async () => (await issue("APP-4120")).status.name === "Ready for testing", "status from the chat");
    await bar.getByRole("button", { name: /Change status: Ready for testing/ }).click();
    await page.getByRole("menuitem", { name: "Done" }).click();
    const done = page.getByRole("dialog", { name: "APP-4120 · Done" });
    assert.ok(await done.getByRole("button", { name: "Move issue" }).isDisabled());
    await done.getByRole("combobox").first().click();
    await page.getByRole("option", { name: "Done", exact: true }).click();
    await done.getByLabel("Time spent today (optional)").fill("30m");
    await done.getByRole("button", { name: "Move issue" }).click();
    await until(async () => (await issue("APP-4120")).status.name === "Done", "done with resolution");
    await until(async () => (await issue("APP-4120")).timeSpentSeconds === 7200, "time logged with the transition");
    await bar.getByRole("button", { name: "Open APP-4120" }).click();
    await full.getByRole("heading", { name: "table-data | Replace withState", exact: true }).waitFor();
    await full.locator(".jira-row").first().waitFor();
    await full.getByRole("button", { name: "Board", exact: true }).click();
    await card("APP-4120").getByText("1 chat").waitFor();

    const now = new Date();
    const monday = new Date(now);
    monday.setDate(now.getDate() - ((now.getDay() + 6) % 7));
    const iso = (offset) => {
      const date = new Date(monday);
      date.setDate(monday.getDate() + offset);
      return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
    };
    await page.route("**/api/jira/chat-time", (route) => route.fulfill({ json: [{ siteId: "server:demo", key: "APP-8483", title: "Services fail liveness probes", date: iso(1), seconds: 6400 }] }));
    await page.getByRole("radio", { name: "My work" }).click();
    const day = (offset) => page.locator(`.jira-day[data-date="${iso(offset)}"]`);
    await day(0).getByRole("button", { name: /Daily/ }).waitFor();
    const suggested = page.getByRole("group", { name: "Suggested from chats: APP-8483" });
    await suggested.getByText("1h 45m").waitFor();
    await page.mouse.move(0, 0);
    await until(async () => (await page.locator(".jira-day[data-today] .jira-day-add").evaluate((button) => getComputedStyle(button).opacity)) === "0", "one visible Log time button");
    await shot("my-work");
    await suggested.getByRole("button", { name: "Add", exact: true }).click();
    assert.equal(await work.getByLabel("Time spent", { exact: true }).inputValue(), "1h 45m");
    await work.getByRole("button", { name: "Log time", exact: true }).click();
    await suggested.waitFor({ state: "detached" });
    await day(1).getByRole("button", { name: /Services fail/ }).waitFor();

    await page.locator(".jira-work-bar").getByRole("button", { name: "Log time", exact: true }).click();
    const picker = work.getByRole("combobox", { name: "Issue" });
    await picker.fill("3424");
    await work.getByRole("option", { name: /APP-3424/ }).waitFor();
    await until(async () => (await work.getByRole("option").count()) === 1, "search narrowed");
    await work.getByRole("option").locator(".jira-kind").waitFor();
    await shot("work-search");
    await page.keyboard.press("Enter");
    assert.match(await picker.inputValue(), /^APP-3424 · /);
    await work.getByLabel("Description").fill("Modelling");
    await work.getByRole("checkbox", { name: "Period" }).click();
    const long = (value) => new Date(value + "T12:00").toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
    const short = (value) => new Date(value + "T12:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
    const pickDate = async (name, value) => {
      await work.getByRole("button", { name: new RegExp("^" + name + ": ") }).click();
      const calendar = page.getByRole("dialog", { name, exact: true });
      const target = calendar.getByRole("button", { name: long(value), exact: true });
      for (let step = 0; step < 3 && !(await target.count()); step++) await calendar.getByRole("button", { name: "Next month" }).click();
      if (name === "To") await shot("work-calendar");
      await target.click();
      await calendar.waitFor({ state: "detached" });
      await work.getByRole("button", { name: name + ": " + short(value), exact: true }).waitFor();
    };
    await pickDate("From", iso(0));
    await pickDate("To", iso(7));
    await work.getByLabel("Time spent", { exact: true }).fill("2h");
    await work.getByText("Work days: 6, total 12h. Weekends are skipped.").waitFor();
    await shot("work-period");
    await work.getByRole("button", { name: "Log time", exact: true }).click();
    await work.waitFor({ state: "detached" });
    await until(async () => (await page.locator(".jira-entry", { hasText: "Modelling" }).count()) === 5, "week entries");

    await day(2).getByRole("button", { name: /Modelling/ }).click();
    await work.getByLabel("Time spent", { exact: true }).fill("3h");
    await work.getByRole("button", { name: "Save", exact: true }).click();
    await day(2).getByRole("button", { name: /Modelling.*3h/ }).waitFor();
    await day(2).getByRole("button", { name: /Modelling/ }).click();
    await work.getByRole("button", { name: "Delete", exact: true }).click();
    await until(async () => (await day(2).getByRole("button", { name: /Modelling/ }).count()) === 0, "entry deleted");
    await undo("Work entry deleted");
    await day(2).getByRole("button", { name: /Modelling.*3h/ }).waitFor();

    await day(4).hover();
    await day(4).locator(".jira-day-add").click();
    await picker.fill("OPS-139");
    await work.getByRole("option", { name: /OPS-139/ }).click();
    assert.match(await picker.inputValue(), /^OPS-139/);
    await work.getByRole("button", { name: "Date: " + short(iso(4)), exact: true }).waitFor();
    await fetch(jira + "/fail?next=1");
    await work.getByLabel("Time spent", { exact: true }).fill("1");
    await work.getByRole("button", { name: "Log time", exact: true }).click();
    await work.getByText("Jira is unavailable").waitFor();
    await work.getByRole("button", { name: "Log time", exact: true }).click();
    await day(4).getByRole("button", { name: /Onboarding plan.*1h/ }).waitFor();
    for (const [width, language] of [[1440, "en"], [1440, "ru"], [1200, "ru"]]) {
      await page.setViewportSize({ width, height: 900 });
      await call("settings/set", { patch: { uiLanguage: language } });
      await page.reload();
      await day(6).hover();
      const layout = await page.locator(".jira-week").evaluate((week) => ({
        overflow: week.scrollWidth - week.clientWidth,
        spill: Math.max(...[...week.querySelectorAll(".jira-day-add")].map((button) => button.getBoundingClientRect().right - button.closest(".jira-day").getBoundingClientRect().right)),
      }));
      assert.ok(layout.overflow <= 0 && layout.spill <= 0, width + " " + language + ": " + JSON.stringify(layout));
      await shot("my-work-" + width + "-" + language);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await call("settings/set", { patch: { uiLanguage: "en" } });
    await page.reload();
    await day(1).getByRole("button", { name: /Services fail/ }).waitFor();
    await page.getByRole("radio", { name: "Board" }).click();
    await page.getByRole("button", { name: "Morgan", exact: true, pressed: true }).waitFor();
    await page.getByRole("radio", { name: "List" }).click();
    await page.getByRole("heading", { name: "Onboarding plan" }).waitFor();
    await shot("list");
    await page.getByRole("radio", { name: "Board" }).click();
    await page.getByRole("button", { name: "Morgan", exact: true, pressed: true }).click();
    await card("APP-9001").waitFor();
    await page.setViewportSize({ width: 1650, height: 900 });
    await call("settings/set", { patch: { uiLanguage: "ru", themeMode: "dark", darkTheme: "dark" } });
    await page.route("**/api/jira/board/config", async route => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...await response.json(), laneStrategy: "none", lanes: [] } });
    });
    await page.reload();
    await page.locator('html[data-theme="dark"][lang=ru] .jira-card[data-issue]').first().waitFor();
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await page.locator(".jira-lane").count(), 0);
    await checkColumns();
    await shot("board-dark-ru");
    assert.deepEqual(errors, []);
    console.log("Jira board, issue page, chat, work log and failure recovery passed");
  } catch (error) {
    if (shots && page) await page.screenshot({ path: shots + "/failure.png" }).catch(() => undefined);
    throw error;
  } finally {
    await browser?.close();
    await preview.close();
  }
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
