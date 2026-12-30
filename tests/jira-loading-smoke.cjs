const assert = require("node:assert/strict");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function run() {
  const preview = await startTempPreview("soviff-jira-loading-", process.env, { fixture: "jira" });
  const shots = process.env.SHOTS;
  let browser;
  let page;
  try {
    browser = await (process.env.WEBKIT ? webkit.launch() : chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] }));
    page = await browser.newPage({ viewport: { width: 1280, height: 560 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const shot = async (name) => shots && (await page.waitForTimeout(450), await page.screenshot({ path: shots + "/" + (process.env.WEBKIT ? "webkit-" : "") + name + ".png" }));
    const call = async (route, data = {}) => (await page.request.post(preview.url + "/api/" + route, { data })).json();
    const held = new Map();
    const hold = (method) => {
      let release;
      const gate = new Promise((resolve) => { release = resolve; });
      held.set(method, gate);
      return () => { held.delete(method); release(); };
    };
    await page.route("**/api/jira/**", async (route) => {
      await held.get(route.request().url().split("/api/jira/")[1]);
      await route.continue().catch(() => undefined);
    });
    const now = new Date();
    const iso = (offset) => {
      const date = new Date(now);
      date.setDate(now.getDate() - ((now.getDay() + 6) % 7) + offset);
      return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
    };
    const log = (dates, comment) => call("jira/worklog/save", { jira: { siteId: "server:demo", worklog: { key: "APP-8483", dates, seconds: 1800, comment } } });
    assert.ok((await log([iso(0), iso(5)], "Work on request OPS-138 with a detailed description of what was done")).ok);
    assert.ok((await log([iso(1), iso(6)], "https://example.test/" + "path".repeat(30))).ok);
    await call("settings/set", { patch: { uiLanguage: "en" } });

    const progress = page.getByRole("progressbar", { name: "Loading…" });
    const skeleton = page.locator(".jira-board-skeleton");
    let release = hold("boards");
    await page.goto(preview.url + "/#screen=tasks");
    await page.addStyleTag({ content: "@layer theme { button { align-items: flex-start; } }" });
    await skeleton.waitFor();
    await shot("loading-boards");
    release();
    release = hold("board/issues");
    await page.getByRole("option", { name: "Atlas Kanban", exact: true }).click();
    await skeleton.getByText("Grooming / Support").waitFor();
    await shot("loading-board");
    await page.evaluate(() => {
      const firstPaint = new MutationObserver(() => {
        const card = document.querySelector('.jira-card[data-issue="APP-9003"]');
        if (!card) return;
        firstPaint.disconnect();
        const measure = () => [card.clientHeight, card.querySelector(".jira-avatar").innerText];
        const initial = measure();
        requestAnimationFrame(() => requestAnimationFrame(() => { window.cardPaint = [initial, measure()]; }));
      });
      firstPaint.observe(document.body, { childList: true, subtree: true });
    });
    release();
    const card = (key) => page.locator(`.jira-card[data-issue="${key}"]`);
    await card("APP-9001").waitFor();
    await skeleton.waitFor({ state: "detached" });
    await page.waitForFunction(() => window.cardPaint);
    const [initialPaint, settledPaint] = await page.evaluate(() => window.cardPaint);
    assert.deepEqual(initialPaint, settledPaint, "first Jira card layout");
    assert.equal(initialPaint[1], "KN");
    await card("APP-9001").focus();
    await card("APP-9001").getByRole("button", { name: "Start chat" }).waitFor();
    await card("APP-9001").getByRole("button", { name: "Log time" }).waitFor();
    const nextControl = process.env.WEBKIT && process.platform === "darwin" ? "Alt+Tab" : "Tab";
    await page.keyboard.press(nextControl);
    await page.keyboard.press(nextControl);
    assert.ok(await card("APP-9001").getByRole("button", { name: "Start chat" })
      .evaluate((node) => document.activeElement === node));
    await page.keyboard.press(nextControl);
    assert.ok(await card("APP-9001").getByRole("button", { name: "Log time" })
      .evaluate((node) => document.activeElement === node));
    await card("APP-9003").hover();
    await card("APP-9003").getByRole("button", { name: "Log time" }).waitFor();
    await card("APP-9003").getByRole("button", { name: "Start chat" }).waitFor();

    const scrollbar = (selector) => page.locator(selector).evaluate((element) => {
      const last = [...element.querySelectorAll(".jira-column-head, .jira-day")].at(-1);
      element.scrollLeft = element.scrollWidth;
      const box = element.getBoundingClientRect();
      const result = {
        scrolls: element.scrollHeight > element.clientHeight,
        width: element.offsetWidth - element.clientWidth,
        clear: last.getBoundingClientRect().right <= box.left + element.clientWidth + 1,
      };
      element.scrollLeft = 0;
      return result;
    });
    await page.setViewportSize({ width: 1280, height: 400 });
    assert.deepEqual(await scrollbar(".jira-board"), { scrolls: true, width: 11, clear: true });
    await page.setViewportSize({ width: 1280, height: 560 });

    const checkAge = async (key) => {
      await card(key).click();
      const panel = page.locator(".jira-panel");
      await panel.locator(".jira-details").getByText(/days? in this status/).waitFor();
      await panel.getByRole("button", { name: "Close Jira issue preview" }).click();
      await panel.waitFor({ state: "detached" });
    };
    await checkAge("APP-3424");
    const releaseTimes = hold("board/times");
    const releaseTotals = hold("board/totals");
    await page.reload();
    await card("APP-9001").waitFor();
    await page.getByRole("button", { name: "Novak", exact: true }).click();
    await card("APP-9001").waitFor({ state: "detached" });
    await card("APP-9003").waitFor();
    await progress.waitFor({ state: "detached" });
    assert.equal(await page.locator(".jira-column-head small", { hasText: " of " }).count(), 0);
    releaseTotals();
    await page.locator(".jira-column-head small", { hasText: "0 of 4" }).waitFor();
    const times = page.waitForResponse((response) => response.url().includes("board/times"));
    releaseTimes();
    await (await times).finished();
    await checkAge("APP-9003");
    const requests = [];
    const record = (request) => requests.push(request.url().split("/api/")[1]);
    page.on("request", record);
    await page.getByRole("button", { name: "Rivera", exact: true }).click();
    await progress.waitFor({ state: "detached" });
    await page.getByRole("button", { name: "Reset", exact: true }).click();
    await card("APP-9001").waitFor();
    page.off("request", record);
    assert.ok(requests.includes("jira/board/issues"));
    assert.deepEqual(requests.filter((route) => /board\/(times|totals)/.test(route)), [], "filters load cards only");

    release = hold("board/issues");
    await page.getByRole("button", { name: "Morgan", exact: true }).click();
    await progress.waitFor();
    await card("APP-9001").waitFor();
    assert.equal(await card("APP-9001").getAttribute("draggable"), "false");
    assert.ok(await card("APP-9001").evaluate(n => n.closest("[inert]") !== null));
    await page.waitForFunction(() => Number(getComputedStyle(document.querySelector("[data-stale] .jira-board").parentElement).opacity) < 0.7);
    await shot("loading-filter");
    release();
    await card("APP-9001").waitFor({ state: "detached" });
    await progress.waitFor({ state: "detached" });
    await page.getByRole("button", { name: "Reset", exact: true }).click();
    await card("APP-9001").waitFor();

    release = hold("issue");
    await card("APP-4120").click();
    const panel = page.getByRole("complementary", { name: "Jira issue" });
    await panel.getByRole("status", { name: "Loading…" }).waitFor();
    assert.equal(await panel.getByText("No description provided.").count(), 0);
    release();
    await panel.getByRole("heading", { name: "Goal:" }).waitFor();
    release = hold("update");
    await panel.getByRole("button", { name: /Change status/ }).click();
    await page.getByRole("menuitem", { name: "Code review" }).click();
    await card("APP-4120").getByRole("img", { name: "Saving…" }).waitFor();
    assert.ok(await panel.getByRole("button", { name: "Change status: Code review" }).isDisabled());
    release();
    await card("APP-4120").getByRole("img", { name: "Saving…" }).waitFor({ state: "detached" });
    await page.route("**/api/jira/issue", (route) => route.fulfill({ status: 500, body: "Jira is unavailable" }), { times: 1 });
    await card("APP-5448").click();
    await panel.getByRole("alert").waitFor();
    await panel.getByRole("button", { name: "Retry" }).click();
    await panel.getByRole("alert").waitFor({ state: "detached" });
    await page.keyboard.press("Escape");

    release = hold("worklogs");
    await page.evaluate(() => { localStorage.setItem("soviff.jira.view-mode.v1", "time"); });
    await page.reload();
    await page.addStyleTag({ content: "@layer theme { button { align-items: flex-start; } }" });
    await page.locator(".jira-day .animate-pulse").first().waitFor();
    await progress.waitFor();
    assert.equal(await page.locator(".jira-day header", { hasText: "0h of" }).count(), 0, "no zero hours while loading");
    await shot("loading-week");
    release();
    const entries = page.locator("button.jira-entry");
    await entries.first().waitFor();
    assert.equal(await page.locator(".jira-day .animate-pulse").count(), 0);
    const spill = await entries.evaluateAll((items) => items.map((item) => Math.max(...[...item.querySelectorAll("span, b")].map((part) => part.getBoundingClientRect().right)) - item.getBoundingClientRect().right));
    assert.ok(spill.length >= 5 && Math.max(...spill) <= 0, "text stays inside work entries: " + spill);
    await shot("week");
    assert.equal(await page.locator(".jira-week").evaluate((element) => element.scrollHeight - element.clientHeight), 0, "week scrolls only when entries need it");
    await page.setViewportSize({ width: 1280, height: 200 });
    assert.deepEqual(await scrollbar(".jira-week"), { scrolls: true, width: 11, clear: true });
    await page.setViewportSize({ width: 1280, height: 560 });

    release = hold("worklogs");
    await page.getByRole("button", { name: "Previous week" }).click();
    await page.locator(".jira-day .animate-pulse").first().waitFor();
    release();
    await page.locator(".jira-day header", { hasText: "0h of 8h" }).first().waitFor();
    await page.getByRole("button", { name: "Today", exact: true }).click();
    release = hold("worklogs");
    const removed = page.locator(`.jira-day[data-date="${iso(0)}"]`).getByRole("button", { name: /OPS-138/ });
    await removed.click();
    const work = page.getByRole("dialog", { name: "Work" });
    await work.getByRole("button", { name: "Delete", exact: true }).click();
    await removed.waitFor({ state: "detached" });
    await progress.waitFor();
    release();

    await page.locator(".jira-work-bar").getByRole("button", { name: "Log time", exact: true }).click();
    const picker = work.getByRole("combobox", { name: "Issue" });
    await work.getByRole("option").first().waitFor();
    release = hold("pick");
    await picker.fill("OPS-139");
    await page.keyboard.press("Enter");
    assert.equal(await picker.inputValue(), "OPS-139", "Enter waits for matching issues");
    release();
    await page.waitForFunction(() => document.querySelectorAll('[role="option"]').length === 1);
    await page.keyboard.press("Enter");
    assert.match(await picker.inputValue(), /^OPS-139 · /);
    await page.keyboard.press("Escape");
    await work.waitFor({ state: "detached" });

    await page.getByRole("radio", { name: "List" }).click();
    await page.getByRole("heading", { name: "Onboarding plan" }).waitFor();
    const offset = await page.evaluate(() => {
      const row = document.querySelector(".jira-list div[role=button]");
      const head = document.querySelector(".jira-list-head");
      return Math.max(...[0, 1, 2].map((index) => Math.abs(row.children[index].getBoundingClientRect().left - head.children[index].getBoundingClientRect().left)));
    });
    assert.ok(offset <= 1, "list columns match the header: " + offset);
    release = hold("issues");
    await page.getByRole("combobox", { name: "Jira issue views" }).click();
    await page.getByRole("option", { name: "Done", exact: true }).click();
    await progress.waitFor();
    await page.getByRole("heading", { name: "Onboarding plan" }).waitFor();
    await shot("loading-list");
    release();
    await progress.waitFor({ state: "detached" });

    await page.getByRole("radio", { name: "Board" }).click();
    await card("APP-9001").waitFor();
    release = hold("issue-types");
    await page.getByRole("button", { name: "New Jira issue" }).click();
    const create = page.getByRole("dialog", { name: "Create Jira issue" });
    await create.getByRole("combobox", { name: "Issue type" }).getByText("Loading…").waitFor();
    release();
    await create.getByRole("combobox", { name: "Issue type" }).getByText("Task").waitFor();
    await create.getByPlaceholder("Short summary of the issue").fill("Created from Soviff");
    await create.getByRole("combobox", { name: "Assignee" }).click();
    await page.getByRole("option", { name: "Sam Rivera" }).click();
    await create.getByRole("button", { name: "Create issue" }).click();
    await create.waitFor({ state: "detached" });
    const made = page.locator(".jira-card", { hasText: "Created from Soviff" });
    await made.waitFor();
    await made.getByRole("img", { name: "Sam Rivera" }).waitFor();
    assert.deepEqual(errors, []);
    console.log("Jira loading states, scrollbars and work entry text passed");
  } catch (error) {
    if (shots && page) await page.screenshot({ path: shots + "/failure-loading.png" }).catch(() => undefined);
    throw error;
  } finally {
    await browser?.close();
    await preview.close();
  }
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
