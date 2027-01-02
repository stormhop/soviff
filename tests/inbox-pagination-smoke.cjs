const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { demoActivity } = require("./lib/activity.cjs");

const engine = process.env.WEBKIT ? webkit : chromium;
const base = Date.now();
const at = (mins) => new Date(base - mins * 60000).toISOString();
const jira = (id, age, item, title, body, readAt = "") => ({
  id,
  createdAt: at(age),
  service: "Jira",
  accountId: "site",
  spaceId: "default",
  projectId: "APP",
  context: "APP",
  actor: "Александр Волков",
  item,
  title,
  body,
  kind: body.includes(" → ") ? "service.status" : "service.comment",
  readAt,
});
const done = (id, age, title = "Реализуй задачу по миграции данных") => ({
  id,
  createdAt: at(age),
  threadId: "checks",
  tabId: "chat:checks",
  workspaceId: "retry-checks",
  kind: "completed",
  title,
  body: "Agent finished a turn",
  readAt: at(2),
});
const issue = "Замедление обработки событий в очереди";
const recent = [
  done("agent-1", 25),
  jira("status", 26, "APP-20418", issue, "Waiting for release → Closed"),
  done("agent-2", 31),
  done("agent-3", 35),
  done("agent-4", 38),
  {
    ...jira(
      "comment",
      52,
      "APP-20453",
      "Реализация подписки на события",
      "Проверь, пожалуйста, как поведёт себя подписка после переподключения.",
    ),
    actor: "Анна Белова",
    count: 2,
  },
  {
    ...jira(
      "review",
      55,
      "!842",
      "Добавить проверку схемы при импорте",
      "Нужен твой взгляд на обратную совместимость.",
    ),
    service: "GitLab",
    context: "form-builder",
    kind: "service.review",
    actor: "Илья Серов",
  },
  {
    ...done("question", 63, "Повторный запуск задания"),
    kind: "question",
    body: "Повторять только задания с ошибкой или все отменённые тоже?",
    readAt: "",
  },
  {
    ...jira("checks-failed", 69, "#128", "Обновить сборку для macOS", "build-macos · integration-tests"),
    service: "GitHub",
    context: "soviff",
    kind: "service.checks.failed",
    actor: "",
  },
  {
    ...jira("assigned", 82, "APP-20462", "Фильтрация событий по исполнителю", ""),
    kind: "service.assigned",
    actor: "Мария Орлова",
  },
  { ...done("ready", 97, "Проверь ответы при ошибке"), readAt: "" },
  {
    ...jira(
      "older",
      116,
      "APP-20418",
      issue,
      "Проверила на стенде. После обновления очередь разбирается за 4 секунды, задержек больше нет.",
      at(40),
    ),
    actor: "Анна Белова",
  },
  jira("older-status", 135, "APP-20418", issue, "In testing → Waiting for release", at(40)),
  jira("old-status", 203, "APP-20418", issue, "In progress → In testing", at(40)),
];
const percentile = (values, p) =>
  Math.round([...values].sort((a, b) => a - b)[Math.ceil(values.length * p) - 1] * 10) / 10;
async function run() {
  const preview = await startTempPreview("soviff-inbox-", process.env, { fixture: "demo" });
  let browser, page;
  const shots = process.env.ACTIVITY_SHOTS;
  const shot = async (label) => {
    if (!shots || !page) return;
    await fs.mkdir(shots, { recursive: true });
    await page.mouse.move(1, 1);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: path.join(shots, label + ".png"), animations: "disabled" });
  };
  try {
    demoActivity(preview, recent, 10000 - recent.length);
    const post = async (route, data = {}) => {
      const response = await fetch(preview.url + "/api/" + route, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      const text = await response.text();
      assert.equal(response.status, 200, route + " " + text.slice(0, 200));
      return { data: JSON.parse(text), bytes: Buffer.byteLength(text) };
    };
    const stats = {};
    for (const [name, route, args, runs] of [
      ["legacy", "activity/list", {}, 3],
      ["summary", "activity/summary", {}, 8],
      ["first", "activity/page", { page: 1, limit: 20 }, 8],
      ["last", "activity/page", { page: 500, limit: 20 }, 5],
    ]) {
      const samples = [];
      let bytes;
      for (let i = 0; i < runs; i++) {
        const start = performance.now();
        const response = await post(route, args);
        samples.push(performance.now() - start);
        bytes = response.bytes;
        if (name === "legacy") assert.equal(response.data.length, 10000);
        else if (name === "summary") assert.equal(response.data.latest.id, "status");
        else {
          assert.equal(response.data.total, 10000);
          assert.equal(response.data.items.length, 20);
        }
      }
      stats[name] = { median: percentile(samples, 0.5), p95: percentile(samples, 0.95), bytes };
    }
    assert.ok(stats.first.bytes < stats.legacy.bytes / 50);
    console.log("HTTP", JSON.stringify(stats));
    await post("settings/set", {
      patch: { uiLanguage: "ru", themeMode: "dark", darkTheme: "github-dimmed", onboarding: { done: true } },
    });
    browser = await engine.launch();
    page = await browser.newPage({
      locale: "ru-RU",
      viewport: { width: 1390, height: 880 },
      reducedMotion: "reduce",
    });
    page.setDefaultTimeout(7500);
    const errors = [],
      requests = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    page.on("request", (r) => {
      if (r.url().includes("/api/activity/")) requests.push(r.url().split("/api/")[1]);
    });
    const waitFrame = () =>
      page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
      );
    const visible = (selector) => page.locator(selector).first().waitFor();
    const click = async (selector) => {
      await page.locator(selector).first().click();
      await waitFrame();
    };
    const button = (label) => click('button[aria-label="' + label + '"]');
    const range = async (text) => {
      await page.locator(".inbox-range").filter({ hasText: text }).waitFor();
      await page.locator('.inbox-scroll[aria-busy="false"]').waitFor();
    };
    const scroll = page.locator(".inbox-scroll");
    const anchor = () =>
      scroll.evaluate((el) => {
        const top = el.getBoundingClientRect().top;
        const row = [...el.querySelectorAll("[data-activity-inbox-key]")].find(
          (r) => r.getBoundingClientRect().bottom > top + 1,
        );
        return [row?.dataset.activityInboxKey, Math.round(row?.getBoundingClientRect().top - top)];
      });
    await page.goto(preview.url);
    const footer = page.locator(".ws-nav");
    await footer.locator(".dock-count[data-waiting]").waitFor();
    await page.waitForTimeout(450);
    await shot("01-signal");
    assert.equal(requests.includes("activity/list"), false);
    assert.equal(requests.includes("activity/page"), false);
    assert.equal(await footer.locator(".dock-count[data-waiting]").textContent(), "1");
    assert.equal((await footer.boundingBox()).height, 44);
    assert.doesNotMatch(await footer.innerText(), /APP-20418|Closed/);
    await click(".ws-nav .ws-nav-row");
    await visible(".inbox-screen");
    assert.equal(await page.locator(".inbox-tabs .inbox-count").textContent(), String(recent.filter((item) => !item.readAt).length));
    await range("20 из 10000");
    await page.evaluate(() => document.fonts.ready);
    const height = await scroll.evaluate((el) => el.scrollHeight);
    for (const fraction of [0.35, 0.65, 1, 0.5, 0]) {
      await scroll.evaluate((el, fraction) => (el.scrollTop = fraction * (el.scrollHeight - el.clientHeight)), fraction);
      await waitFrame();
      assert.equal(await scroll.evaluate((el) => el.scrollHeight), height, "Scrolling must not resize the thumb");
    }
    await visible('[data-activity-inbox-key="status"]');
    assert.match(await page.locator('[data-activity-inbox-key="status"]').textContent(), /Closed.*APP-20418/);
    await shot("02-panel");
    await click(".inbox-group-toggle");
    await visible('[data-activity-inbox-key="agent-4"]');
    await click(".inbox-group-toggle");
    const source = (name) => click('.inbox-sources [data-inbox-source="' + name + '"]');
    await source("Jira");
    await range("6 из 6");
    await source("GitLab");
    await range("7 из 7");
    await source("GitHub");
    await range("8 из 8");
    await shot("02-sources");
    await source("Jira");
    await range("2 из 2");
    await source("GitLab");
    await source("GitHub");
    await range("20 из 10000");
    await visible(".inbox-screen");
    await visible(".inbox-related-row");
    await shot("03-screen");
    assert.equal(await page.locator(".inbox-letter h2").textContent(), issue);
    await click(".inbox-related-row");
    await visible(".inbox-details-scroll .inbox-detail-body");
    await click('[data-activity-inbox-key="status"] .inbox-row');
    const times = await page.evaluate(async () => {
      const elapsed = [];
      const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
      for (let page = 2; page <= 16; page++) {
        const start = performance.now();
        document.querySelector('.inbox-pager button[aria-label="Следующая страница"]').click();
        const expected = (page - 1) * 20 + 1 + "–" + page * 20 + " из 10000";
        do {
          await nextFrame();
          if (performance.now() - start > 3000) throw Error("Page did not settle: " + expected);
        } while (
          document.querySelector(".inbox-range")?.textContent !== expected ||
          document.querySelector(".inbox-scroll")?.getAttribute("aria-busy") !== "false"
        );
        elapsed.push(performance.now() - start);
      }
      return elapsed;
    });
    console.log(
      "Page click to ready frame",
      JSON.stringify({ median: percentile(times, 0.5), p95: percentile(times, 0.95) }),
    );
    if (process.env.PERF_STRICT) assert.ok(percentile(times, 0.95) < 200);
    await button("Первая страница");
    await range("1–20 из 10000");
    await button("Следующая страница");
    await range("21–40 из 10000");
    await scroll.evaluate((el) => (el.scrollTop = 310));
    await waitFrame();
    const reading = await anchor();
    const heading = await page.locator(".inbox-letter h2").textContent();
    demoActivity(
      preview,
      [jira("arrived", 0, "APP-20472", "Новое событие", "Пришёл ещё один комментарий.")],
      0,
      false,
    );
    await post("activity/change", { action: "read", ids: ["ready"] });
    await visible(".inbox-arrival");
    assert.deepEqual(await anchor(), reading);
    assert.equal(await page.locator(".inbox-letter h2").textContent(), heading);
    await shot("04-arrived");
    await click(".inbox-arrival");
    await range("1–20 из 10001");
    await visible('[data-activity-inbox-key="arrived"]');
    await button("Последняя страница");
    await range("10001–10001 из 10001");
    await click(".inbox-list > .inbox-more:first-child");
    await range("9981–10001 из 10001");
    await visible('[data-activity-inbox-key="old-9986"]');
    await button("Первая страница");
    await range("20 из 10001");
    let maxRows = 0;
    for (let i = 0; i < 7; i++) {
      await scroll.evaluate((el) => (el.scrollTop = el.scrollHeight));
      await page.waitForTimeout(170);
      const before = await anchor();
      assert.ok(before[0]);
      await click(".inbox-list > .inbox-more:last-child");
      await range(40 + i * 20 + " из 10001");
      await page.waitForTimeout(100);
      const after = await anchor();
      const mounted = await page.locator("[data-activity-inbox-key]").count();
      maxRows = Math.max(maxRows, mounted);
      assert.ok(
        after[0] === before[0] && Math.abs(after[1] - before[1]) <= 2,
        JSON.stringify({ i, before, after }),
      );
    }
    assert.ok(maxRows <= 100);
    const contiguous = async (label) => {
      const rows = await scroll.evaluate((el) => {
        const newer = el.querySelector(".inbox-list > .inbox-more:first-child");
        const top = newer ? newer.getBoundingClientRect().bottom + 4 : el.getBoundingClientRect().top - el.scrollTop;
        return [...el.querySelectorAll("[data-activity-inbox-key]")].map((row) => {
          const box = row.getBoundingClientRect();
          return [box.top - top, box.bottom - top];
        });
      });
      assert.ok(rows[0][0] <= 6, label + ": the first event must start at the top");
      for (let i = 1; i < rows.length; i++) assert.ok(Math.abs(rows[i][0] - rows[i - 1][1]) <= 1, label + ": gap before row " + i);
    };
    await contiguous("loaded pages");
    await button("Первая страница");
    await range("20 из 10001");
    await scroll.evaluate((el) => (el.scrollTop = 420));
    await waitFrame();
    const kept = await anchor();
    for (const action of ["unread", "read"]) {
      await post("activity/change", { action, ids: ["agent-2", "agent-3", "agent-4"] });
      await page.locator('[data-activity-inbox-key="agent-4"]').waitFor({ state: action === "read" ? "detached" : "attached" });
      await waitFrame();
      const now = await anchor();
      assert.ok(now[0] === kept[0] && Math.abs(now[1] - kept[1]) <= 1, action + " above moved the list " + JSON.stringify({ kept, now }));
      await contiguous(action);
    }
    const frames = await scroll.evaluate(async (el) => {
      const times = [];
      let prev = performance.now();
      for (let i = 0; i < 90; i++) {
        el.scrollTop += i < 45 ? 42 : -42;
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const now = performance.now();
        if (i > 2) times.push(now - prev);
        prev = now;
      }
      return times;
    });
    console.log(
      "Scrolling",
      JSON.stringify({
        maxRows,
        frameP95: percentile(frames, 0.95),
        longFrames: frames.filter((t) => t > 50).length,
      }),
    );
    if (process.env.PERF_STRICT) assert.ok(percentile(frames, 0.95) < 50);
    await button("К началу ленты");
    assert.equal(await scroll.evaluate(el => el.scrollTop), 0);
    await range("20 из 10001");
    await visible(".inbox-screen");
    await range("1–20 из 10001");
    await page.keyboard.press("ControlOrMeta+f");
    await page.waitForSelector(".inbox-search input:focus");
    await page.keyboard.insertText("ЗАМЕДЛЕНИЕ");
    await range("1–4 из 4");
    await page.keyboard.press("Escape");
    await range("1–20 из 10001");
    await page.setViewportSize({ width: 900, height: 640 });
    await click('[data-activity-inbox-key="status"] .inbox-row');
    await visible(".inbox-detail-back");
    await click(".inbox-detail-back");
    await visible(".inbox-feed");
    await page.setViewportSize({ width: 1390, height: 880 });
    await post("settings/set", { patch: { themeMode: "light" } });
    await page.reload();
    await visible(".inbox-screen");
    await click('[data-activity-inbox-key="status"] .inbox-row');
    await visible(".inbox-related-row");
    await shot("05-screen-light");
    await click(".shell-titlebar button:has(.lucide-panel-left)");
    assert.equal((await page.locator(".col-side").boundingBox()).width, 0);
    await visible(".inbox-scroll");
    await shot("06-panel-light");
    await visible(".inbox-screen");
    await range("1–20 из 10001");
    await click('[data-activity-inbox-key="status"] .inbox-row');
    const focused = page.locator('[data-activity-inbox-key="comment"]');
    await focused.locator(".inbox-row").focus();
    await page.keyboard.press("m");
    await page.locator('[data-activity-inbox-key="comment"]:not([data-inbox-unread])').waitFor();
    assert.equal(
      await page.locator('[data-activity-inbox-key="status"]').getAttribute("data-inbox-unread"),
      "true",
    );
    await click(".inbox-detailbar button:last-child");
    await range("1–20 из 10000");
    await page
      .locator("[data-sonner-toast]")
      .filter({ hasText: "Убрано из входящих" })
      .getByRole("button", { name: "Отменить" })
      .click();
    await range("1–20 из 10001");
    await visible('[data-activity-inbox-key="status"][data-inbox-unread]');
    await button("Отметить всё прочитанным");
    await page.locator(".inbox-tabs button").nth(1).filter({ hasText: "1" }).waitFor();
    await click(".inbox-tabs button:last-child");
    await range("1–1 из 1");
    await visible(".inbox-detail-approval input");
    assert.equal((await post("activity/summary")).data.waiting.length, 1);
    assert.equal(requests.includes("activity/list"), false);
    assert.deepEqual(errors, []);
    console.log("Activity inbox, real SQLite, 10000 events passed");
  } catch (error) {
    await shot("failure");
    throw error;
  } finally {
    await browser?.close();
    await preview.close();
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
