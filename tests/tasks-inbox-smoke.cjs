const assert = require("node:assert/strict");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
async function run() {
  const preview = await startTempPreview("soviff-inbox-", process.env, { fixture: "demo" });
  let browser;
  try {
    browser = await (process.env.WEBKIT ? webkit : chromium).launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    let active = "work",
      resolved = false,
      updated = [],
      created;
    const language = process.env.TASK_LANGUAGE || "en";
    const project = { key: "ATL", name: "Atlas", id: "21" };
    const states = ["К работе", "В работе", "На ревью", "Готово"];
    const issues = [
      "Сохранить последние запросы",
      "Пагинация результатов поиска",
      "Перезапуск упавших проверок",
      "Показать историю синхронизации",
      "Проверить права на экспорт",
      "Уведомления о смене статуса",
      "Убрать дубликаты подсказок",
      "Кэшировать список проектов",
    ].map((title, i) => ({
      key: "ATL-" + (41 + i),
      id: String(i),
      title,
      project,
      issueType: { id: "task", name: "Task" },
      siteId: "jira",
      status: {
        id: String(i % 4),
        name: states[i % 4],
        categoryKey: ["new", "indeterminate", "indeterminate", "done"][i % 4],
      },
      storyPoints: i + 1,
      labels: [["Поиск", "API", "Платформа", "Синхронизация"][i % 4]],
      assignee: { accountId: "alex", displayName: "Алексей Смирнов" },
      description: "Загружать по 50 результатов за раз. При смене фильтра сбрасывать курсор.",
      url: "https://jira.example.test/browse/ATL-" + (41 + i),
      updatedAt: "2026-12-10",
      createdAt: "2026-12-02",
    }));
    await page.route("**/api/integrations/accounts", (r) => {
      const req = r.request().postDataJSON();
      if (req.action === "select") active = req.id;
      return r.fulfill({
        json: {
          active: { GitLab: active, GitHub: "personal" },
          accounts: [
            { id: "work", login: "alex", host: "gitlab.example.test", provider: "GitLab" },
            { id: "home", login: "sam", host: "gitlab.com", provider: "GitLab" },
            { id: "personal", login: "alex", host: "github.com", provider: "GitHub" },
          ],
        },
      });
    });
    await page.route("**/api/integrations/jira/status", (r) =>
      r.fulfill({
        json: {
          connected: true,
          activeSiteId: "jira",
          sites: [
            { id: "jira", displayName: "Factory", siteUrl: "https://jira.example.test" },
            { id: "second", displayName: "Secondary", siteUrl: "https://another.example.test" },
          ],
        },
      }),
    );
    await page.route("**/api/jira/**", (r) => {
      const op = r.request().url().split("/api/jira/")[1],
        body = r.request().postDataJSON().jira;
      if (op === "create") created = body;
      if (op === "issues" && body.siteId === "all") {
        return r.fulfill({
          json:
            body.cursors?.second === "more"
              ? { issues: [issues[1]], next: {} }
              : { issues: [issues[0]], next: { second: "more" } },
        });
      }
      if (op === "update") updated.push(body.update);
      const res = {
        projects:
          body.siteId === "all"
            ? [
                { ...project, siteId: "jira" },
                { ...project, siteId: "second" },
              ]
            : [{ ...project, siteId: "jira" }],
        "issue-types": [{ id: "1", name: "Task" }],
        create: { ok: true, key: "ATL-87" },
        issues: body.query === "missing" ? [] : issues,
        issue: issues[1],
        boards: [{ name: "Factory", type: "scrum", id: 12 }],
        sprints: [{ id: 14, name: "Sprint 24" }],
        "board/config": {
          id: 12, name: "Factory", type: "scrum", rank: 1002, laneStrategy: "none", lanes: [], quickFilters: [],
          columns: states.map((name, i) => ({ name, statusIds: [String(i)] })),
        },
        "board/issues": { issues: body.scope?.query === "missing" ? [] : issues, total: issues.length },
        worklogs: { worklogs: [], hoursPerDay: 8 },
        myself: { accountId: "alex", displayName: "Алексей Смирнов" },
        "status-order": { rank: 1002, columns: states.map((name, i) => ({ name, statusIds: [String(i)] })) },
        transitions: [{ id: "start", name: "Start", to: issues[1].status }],
        update: { ok: true },
        rank: true,
        "edit-fields": {
          summary: { name: "Название", current: issues[1].title, schema: { type: "string" }, required: true },
          description: {
            name: "Описание",
            current: issues[1].description,
            multiline: true,
            schema: { type: "string" },
          },
          assignee: { name: "Исполнитель", schema: { type: "user" }, current: { accountId: "alex", displayName: "Алексей Смирнов" } },
          customfield_12: { name: "Исполнитель", schema: { type: "user" } },
          customfield_13: { name: "Ревьюер", schema: { type: "user" } },
          customfield_14: { name: "Approvers", schema: { type: "array", items: "user" } },
          customfield_15: { name: "Organizations", schema: { type: "array", items: "organization" } },
          customfield_16: { name: "Request participants", schema: { type: "array", items: "user" } },
          customfield_10: { name: "Story points", current: 5, schema: { type: "number" } },
          duedate: { name: "Срок", current: "2026-12-17", schema: { type: "date" } },
          priority: {
            name: "Приоритет",
            current: { id: "1", name: "Высокий" },
            allowedValues: [
              { id: "1", name: "Высокий" },
              { id: "2", name: "Средний" },
            ],
            schema: { type: "priority" },
          },
        },
      };
      return r.fulfill({ json: res[op] ?? [] });
    });
    await page.route("**/api/hosted/source", (r) => r.fulfill({ json: "GitHub" }));
    const requests = [];
    const messages = [
      {
        author: "alex",
        body: "Мержим после https://gitlab.example.test/factory/docker/images/-/merge_requests/251",
        createdAt: "2026-12-11T09:30:00Z",
      },
      {
        author: "maria",
        body: "А образ уже собрали? В том репозитории нет CI.",
        createdAt: "2026-12-11T10:12:00Z",
      },
      {
        author: "alex",
        body: "Да, сборку добавили в задачу https://jira.example.test/browse/ATL-219\nОбраз с тегом `18.0` уже в реестре.",
        createdAt: "2026-12-11T10:38:00Z",
      },
    ];
    let emptyReviews = false;
    let emptyAssigned = false;
    let failNext;
    await page.route("**/api/hosted/inbox**", (r) => {
      const op = r.request().url().split("/api/hosted/")[1],
        body = r.request().postDataJSON(),
        gh = body.provider === "GitHub";
      if (op === "inbox" || op === "inbox/issues") requests.push(body);
      if (op === failNext?.op) {
        const { error, code } = failNext;
        failNext = undefined;
        return r.fulfill({ status: 400, json: { error, code } });
      }
      if (op === "inbox" && (body.query === "missing" || (gh && emptyReviews && body.action === "review"))) {
        return r.fulfill({ json: [] });
      }
      if (op === "inbox/issues") {
        if (emptyAssigned && body.action === "assigned") return r.fulfill({ json: [] });
        if (body.query === "bulk") {
          return r.fulfill({
            json: Array.from({ length: 1900 }, (_, i) => ({
              provider: body.provider,
              repo: "factory/api-proxy",
              projectId: "",
              kind: "Issue",
              id: "#" + (i + 1),
              number: i + 1,
              title: "Bulk issue " + (i + 1),
              url: "https://example.test/issues/" + (i + 1),
              state: "open",
              updated: "2026-12-10",
              labels: ["bug"],
              assignees: ["alex"],
            })),
          });
        }
        return r.fulfill({
          json:
            body.query === "missing"
              ? []
              : [
                  {
                    provider: body.provider,
                    repo: "factory/api-proxy",
                    projectId: "",
                    kind: "Issue",
                    id: "#20",
                    number: 20,
                    title: "Issue " + body.issueFilter.state,
                    url: "https://example.test/issues/20",
                    state: body.issueFilter.state === "closed" ? "closed" : "open",
                    updated: "2026-12-10",
                    body: "Issue details",
                    labels: ["bug"],
                    assignees: ["alex"],
                  },
                ],
        });
      }
      if (op === "inbox/comments")
        return r.fulfill({ json: [{ body: "Issue discussion", user: { login: "alex" } }] });
      const json =
        op === "inbox"
          ? [0, 1, 2, 3].map((i) => ({
              provider: body.provider,
              repo: ["factory/api-proxy", "factory/workflow-api", "factory/configurator", "factory/settings"][
                i
              ],
              projectId: "",
              kind: gh ? "PR" : "MR",
              id: (gh ? "#" : "!") + (218 - i),
              number: 218 - i,
              author: body.account.siteId === "home" ? "sam" : "alex",
              title: body.account.siteId === "home" ? "Personal project" : issues[i + 1].title,
              body: "Search results",
              url: "https://example.test/" + i,
              checks: i === 1 ? "FAILED" : "SUCCESS",
              openThreads: i === 0 ? (resolved ? 1 : 2) : 0,
              updated: "2026-12-11",
              state: "Open",
            }))
          : op.endsWith("detail")
            ? {
                headRefName: "atl-42",
                approvals: 1,
                reviewers: ["maria"],
                checks: [{ name: "test", status: "passed" }],
                comments: [
                  {
                    id: "general",
                    path: "",
                    context: "",
                    text: messages.map(({ author, body }) => author + ": " + body).join("\n"),
                    messages,
                  },
                  ...(resolved
                    ? []
                    : [
                        {
                          id: "d1",
                          path: "src/search.ts",
                          context: "Line 48",
                          line: 48,
                          messages: [
                            {
                              author: "maria",
                              body: "При смене фильтра останется курсор от предыдущего запроса. Давай сбросим его.",
                              createdAt: "2026-12-11T11:10:00Z",
                            },
                          ],
                          text: "maria: При смене фильтра останется курсор от предыдущего запроса. Давай сбросим его.",
                        },
                      ]),
                ],
              }
            : op.endsWith("diff")
              ? [
                  {
                    path: "src/search.ts",
                    patch:
                      "@@ -45,6 +45,8 @@ function search(params) {\n   const query = params.query\n-  const limit = 20\n+  const limit = 50\n+  const cursor = params.cursor\n+  return fetchPage(query, cursor, limit)\n }",
                  },
                  { path: "src/search.spec.ts", patch: "@@ -1 +1 @@\n-a\n+b" },
                ]
              : true;
      if (op.endsWith("thread")) {
        assert.equal(body.account.siteId, "work");
        if (body.action === "resolve") {
          assert.equal(body.id, "d1");
          resolved = true;
        } else {
          assert.equal(body.action, "reply");
          assert.equal(body.id, "general");
          messages.push({ author: "alex", body: body.text });
        }
      }
      return r.fulfill({ json });
    });
    await page.request.post(preview.url + "/api/settings/set", { data: { patch: { uiLanguage: language } } });
    await page.addInitScript(() => {
      localStorage.setItem("soviff.jira.view-mode.v1", "board");
      localStorage.setItem("soviff.jira.selected-project.v1:jira", "ATL");
      localStorage.setItem("soviff.tasks.provider.v1", "Jira");
    });
    await page.goto(preview.url + "/#screen=tasks");
    const shot = async (n) => {
      if (!process.env.TASK_SHOTS) return;
      for (const theme of [
        "dark",
        "light",
        ...(["gitlab", "diff", "discussion-narrow"].includes(n) ? ["catppuccin-mocha"] : []),
      ]) {
        await page.evaluate((t) => {
          document.documentElement.dataset.theme = t;
          document.documentElement.classList.toggle("dark", t !== "light");
        }, theme);
        await page.waitForTimeout(300);
        if (["gitlab", "diff", "discussion-narrow"].includes(n)) {
          await page.locator("[data-rail-page]").screenshot({
            path: process.env.TASK_SHOTS + "/" + n + "-panel-" + language + "-" + theme + ".png",
          });
        }
        await page.screenshot({
          path: process.env.TASK_SHOTS + "/" + n + "-" + language + "-" + theme + ".png",
        });
      }
    };
    const card = (n) => page.locator('[data-issue="ATL-' + n + '"]');
    await card(42).waitFor();
    await page.getByText("Factory", { exact: true }).first().waitFor();
    await shot("board");
    const toolbar = page.locator("[data-rail-page-toolbar]");
    const search = toolbar.locator("input");
    const checkLongList = async () => {
      await search.fill("bulk");
      const scroller = page.locator(".rail-page-scroll-region:visible").first();
      await scroller.getByText(/Bulk issue 1$/).hover();
      await page.mouse.wheel(0, 360);
      await page.waitForFunction(() => document.querySelector(".rail-page-scroll-region").scrollTop > 250);
      await scroller.evaluate(async (el) => {
        for (let i = 0; i <= 50; i++) {
          el.scrollTop = ((el.scrollHeight - el.clientHeight) * i) / 50;
          await new Promise(requestAnimationFrame);
        }
      });
      await scroller.getByText(/Bulk issue 1900$/).waitFor();
      assert.ok((await scroller.locator("[data-index]").count()) < 80);
      await page.waitForFunction(() => {
        const el = document.querySelector(".rail-page-scroll-region");
        return el.scrollTop > 0 && el.scrollHeight - el.scrollTop - el.clientHeight < 2;
      });
      await search.fill("");
      await scroller.getByText(/Issue all$/).waitFor();
    };
    const empty = page.locator("[data-task-empty]");
    await search.fill("missing");
    await empty.getByRole("button").click();
    await card(42).waitFor();
    assert.equal(await search.inputValue(), "");
    if (!process.env.WEBKIT) {
      await card(41).dragTo(card(42), { targetPosition: { x: 20, y: 10 } });
      await page.waitForTimeout(500);
      assert.equal(updated[0]?.transitionId, "start");
    }
    await card(42).click();
    for (const width of [1080, 940, 1440]) {
      await page.setViewportSize({ width, height: 740 });
      const preview = page.locator(".jira-panel");
      await preview.waitFor();
      await page.waitForFunction(() => {
        const panel = document.querySelector(".jira-panel");
        const compact = document.querySelector(".jira-page").clientWidth < 760;
        return panel && (panel.clientWidth === panel.parentElement.clientWidth) === compact;
      });
      assert.ok(await preview.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
      if (width === 940) await shot("preview-narrow");
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.locator(".jira-panel .jira-key").click();
    await page.getByRole("button", { name: /^Edit$|^Изменить$/ }).click();
    const points = page.getByLabel("Story points", { exact: true });
    const saveFields = page.getByRole("dialog").getByRole("button", { name: /Save changes|Сохранить/ });
    await points.fill("8");
    await points.fill("5");
    assert(await saveFields.isDisabled());
    await points.fill("8");
    const fieldList = page.locator(".jira-field-list");
    await fieldList.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await shot("fields");
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /Save changes|Сохранить/ })
      .click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    assert.deepEqual(updated.at(-1), { fields: { customfield_10: 8 } });
    await page.keyboard.press("Escape");
    const taskError = page.locator('[data-task-empty="error"]');
    failNext = { op: "inbox", error: 'Get "https://gitlab.example.test/api/v4/merge_requests?search=private": dial tcp: lookup gitlab.example.test: no such host' };
    await page.locator('[data-task-source="gitlab"]').click();
    await taskError.waitFor();
    await shot("gitlab-offline");
    assert.match(await taskError.innerText(), language === "ru" ? /GitLab недоступен/ : /Could not connect to GitLab/);
    assert.doesNotMatch(await taskError.innerText(), /Error:|dial tcp|example.test|private/);
    await taskError.getByRole("button").click();
    await page.getByText(/При смене фильтра/).waitFor();
    const general = page.locator(".review-thread").first();
    assert.equal(await general.locator(".review-message").count(), 3);
    assert.equal(await general.locator("time").count(), 3);
    assert.doesNotMatch(await general.innerText(), /Old line 0/);
    assert.equal(
      await general.getByRole("link", { name: "images !251" }).getAttribute("href"),
      "https://gitlab.example.test/factory/docker/images/-/merge_requests/251",
    );
    await general.getByRole("link", { name: "ATL-219" }).waitFor();
    await page.mouse.move(0, 0);
    await page.setViewportSize({ width: 1456, height: 880 });
    await shot("gitlab");
    for (const width of [860, 670]) {
      await page.setViewportSize({ width, height: 800 });
      assert(await page.locator(".review-detail").evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
      assert(await general.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
      if (width === 860) await shot("discussion-narrow");
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await general.getByRole("button", { name: /Свернуть обсуждение|Collapse discussion/ }).click();
    assert.equal(await general.locator(".review-message").count(), 0);
    await general.getByRole("button", { name: /Развернуть обсуждение|Expand discussion/ }).click();
    await general.getByRole("button", { name: /Ответить|Reply/ }).click();
    const reply = general.getByRole("textbox");
    await reply.fill("Спасибо, проверил.");
    const views = page.locator(".review-tabs [data-slot=toggle-group-item]");
    await views.nth(1).click();
    await page.locator(".review-patch").waitFor();
    await page.getByRole("button", { name: /Discussions on line 48|Обсуждения строки 48/ }).click();
    await page.getByText(/При смене фильтра/).waitFor();
    assert.equal(await general.isVisible(), false);
    await page.getByRole("button", { name: /All discussions|Все обсуждения/ }).click();
    assert.equal(await reply.inputValue(), "Спасибо, проверил.");
    await reply.press("Control+Enter");
    await general.getByText("Спасибо, проверил.").waitFor();
    assert.equal(messages.length, 4);
    const openThreads = toolbar.getByRole("button", { name: /Open threads|С замечаниями/ });
    await openThreads.click();
    assert.equal(await page.locator(".review-row").count(), 1);
    await openThreads.click();
    assert.equal(await page.locator(".review-row").count(), 4);
    await page.locator(".review-row").first().focus();
    await page.keyboard.press("ArrowDown");
    assert.match(await page.locator(".review-detail").innerText(), /!217/);
    await page.keyboard.press("ArrowUp");
    await page.getByText(/При смене фильтра/).waitFor();
    await page.locator(".review-detail").getByRole("button", { name: "ATL-42" }).click();
    await page.getByRole("dialog").getByText("ATL-42", { exact: true }).first().waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await page.getByText(/src\/search.ts.*48/).click();
    await page.locator(".review-patch").waitFor();
    assert.equal(await page.locator('.review-patch [data-highlight="true"]').count(), 1);
    await page.mouse.move(0, 0);
    await shot("diff");
    await page.locator(".review-detail [role=combobox]").click();
    await page.getByRole("option", { name: "src/search.spec.ts" }).click();
    await page.locator(".review-patch").getByText(/\+b/).waitFor();
    await views.first().click();
    await views.nth(1).click();
    await page.locator(".review-patch").getByText(/\+b/).waitFor();
    await views.first().click();
    await page
      .locator(".review-thread")
      .last()
      .getByRole("button", {
        name: /^Resolve thread$|^Закрыть обсуждение$|^Resolve$|^Разрешить$|^Решить$|^Закрыть$|^Отметить решённым$/,
      })
      .click();
    await page.getByText(/При смене фильтра/).waitFor({ state: "hidden" });
    assert.equal(resolved, true);
    await page.locator("[role=combobox]").filter({ hasText: "alex" }).first().click();
    await page.getByRole("option", { name: /sam/ }).click();
    await page.getByText("Personal project", { exact: true }).first().waitFor();
    assert.equal(active, "home");
    await page.locator('[data-task-source="github"]').click();
    await page.getByText(/#218/).first().waitFor();
    await shot("github");
    const header = page.locator("[data-rail-page-header]");
    const source = (name) => page.locator('[data-task-source="' + name + '"]');
    const frame = async () => {
      const box = await header.boundingBox();
      assert.equal(box.y, 0);
      assert.equal(box.height, 44);
      const button = await source("github").boundingBox();
      assert(await header.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
      const reload = await refresh.boundingBox();
      return [box.height, button.x, button.y, button.width, reload.x, reload.y];
    };
    const refresh = header.getByRole("button", { name: /^Refresh$|^Обновить$/ });
    failNext = { op: "inbox", error: "The service did not respond in time.", code: "hosted_timeout" };
    await refresh.click();
    await taskError.waitFor();
    await shot("github-timeout");
    assert.match(await taskError.innerText(), language === "ru" ? /GitHub не ответил вовремя/ : /GitHub did not respond in time/);
    assert.doesNotMatch(await taskError.innerText(), /Error:|deadline exceeded/);
    await taskError.getByRole("button").click();
    await page.locator(".review-row").first().waitFor();
    emptyReviews = true;
    await refresh.click();
    await empty.waitFor();
    await page.mouse.move(0, 0);
    await shot("empty");
    assert.equal(await empty.getAttribute("data-task-empty"), "reviews");
    await empty.getByRole("button").click();
    await page.locator(".review-row").first().waitFor();
    assert.equal(requests.at(-1).action, "author");
    await search.fill("missing");
    await empty.waitFor();
    assert.equal(requests.at(-1).action, "author");
    await source("github").click();
    assert.equal(await search.inputValue(), "missing");
    await empty.getByRole("button").click();
    await page.locator(".review-row").first().waitFor();
    assert.equal(requests.at(-1).action, "author");
    const checkIssueList = async (provider) => {
      const list = page.locator('[data-task-list-scroll="' + provider + '"]');
      await list.getByText(language === "ru" ? "Открыта" : "Open", { exact: true }).waitFor();
      for (const width of [1440, 1100, 940, 700]) {
        await page.setViewportSize({ width, height: 720 });
        const geometry = await list.evaluate((el) => {
          const row = el.querySelector('[role="button"]');
          const actions = row.querySelectorAll("button");
          const right = actions[actions.length - 1].getBoundingClientRect().right;
          return {
            overflow: el.scrollWidth - el.clientWidth,
            gutter: el.getBoundingClientRect().right - right,
            height: row.getBoundingClientRect().height,
          };
        });
        assert.ok(geometry.overflow < 2 && geometry.gutter >= 16, provider + " " + width + " " + JSON.stringify(geometry));
        assert.ok(await toolbar.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
        if (width === 700) await shot(provider + "-compact");
      }
      await page.setViewportSize({ width: 1440, height: 900 });
    };
    const viewsFor = async (type) => {
      assert.deepEqual(await toolbar.locator("[data-slot=toggle-group-item]").allTextContents(), ["Issues", type]);
      assert.equal(await search.getAttribute("placeholder"), (language === "ru" ? "Поиск " : "Search ") + type + "…");
      await toolbar.getByText("Issues", { exact: true }).click();
      await page.getByText(/Issue all$/).first().waitFor();
      assert.equal(await search.getAttribute("placeholder"), language === "ru" ? "Поиск issues…" : "Search Issues…");
    };
    const mine = toolbar.getByRole("button", { name: /^(Assigned to me|Назначено мне)$/ });
    const checkAssigned = async (provider) => {
      const assigned = page.waitForRequest((req) => req.url().endsWith("/hosted/inbox/issues") &&
        req.postDataJSON().provider === provider && req.postDataJSON().action === "assigned");
      await mine.click();
      const request = (await assigned).postDataJSON();
      assert.equal(request.issueFilter.assignee, "");
      assert.equal(request.offset, 1);
      assert.equal(await mine.getAttribute("aria-pressed"), "true");
      await empty.waitFor();
      assert.match(await empty.innerText(), /No issues assigned to you|Нет назначенных вам issues/);
      if (provider === "GitLab") await shot("assigned");
      await empty.getByRole("button").click();
      await page.getByText(/Issue all$/).first().waitFor();
      assert.equal(await mine.getAttribute("aria-pressed"), "false");
    };
    await viewsFor("PR");
    emptyAssigned = true;
    await checkAssigned("GitHub");
    emptyAssigned = false;
    await shot("github-issues");
    await checkIssueList("github");
    failNext = { op: "inbox/issues", error: "GitHub (github.com): 503 Service Unavailable" };
    await refresh.click();
    const banner = page.locator('[data-task-list-scroll="github"] [role="alert"]');
    await banner.waitFor();
    assert.match(await banner.innerText(), language === "ru" ? /GitHub временно недоступен/ : /GitHub is temporarily unavailable/);
    assert.ok(await page.getByText("Issue all", { exact: true }).isVisible());
    await refresh.click();
    await banner.waitFor({ state: "hidden" });
    await header.getByRole("button", { name: /New issue|Создать issue/i }).click();
    const newIssue = page.getByRole("dialog");
    await newIssue.getByRole("heading", { name: /New issue|Создать issue/i }).waitFor();
    await newIssue.getByRole("button", { name: /Create issue|Создать issue/i }).waitFor();
    const title = newIssue.getByRole("textbox", { name: /^(Title|Название)$/ });
    const description = newIssue.getByRole("textbox", { name: /^(Description|Описание)$/ });
    await title.fill("Сохранять позицию в списке");
    await description.fill("Вернуться к **выбранной строке** после закрытия панели.");
    await newIssue.getByRole("button", { name: /Preview description|Предпросмотр описания/ }).click();
    await newIssue.locator("strong").getByText("выбранной строке").waitFor();
    await newIssue.getByRole("button", { name: /Edit description|Изменить описание/ }).click();
    assert.match(await description.inputValue(), /\*\*выбранной строке\*\*/);
    await shot("new-issue");
    await newIssue.getByRole("button", { name: /^(Cancel|Отмена)$/ }).click();
    await newIssue.waitFor({ state: "hidden" });
    await checkLongList();
    await toolbar.locator("[data-rail-page-filter]").click();
    await page.getByRole("button", { name: /^Open$|^Открытые$/ }).waitFor();
    await page.getByRole("button", { name: /^Closed$|^Закрытые$/ }).click();
    await page.keyboard.press("Escape");
    await page.getByText("Issue closed", { exact: true }).click();
    await page.getByText("Issue discussion").waitFor();
    await page.keyboard.press("Escape");
    assert.equal(requests.at(-1).issueFilter.state, "closed");
    await search.fill("missing");
    await empty.getByRole("button").click();
    await page.getByText("Issue all", { exact: true }).waitFor();
    for (const width of [1440, 1080, 860, 700]) {
      await page.setViewportSize({ width, height: 820 });
      await source("jira").click();
      await card(42).waitFor();
      const expected = await frame();
      if (width === 700) {
        assert(
          await toolbar.evaluate((el) =>
            Array.from(el.children).every((child) => child.scrollWidth <= child.clientWidth + 1),
          ),
        );
        await shot("compact-jira");
      }
      await source("gitlab").click();
      await page.locator(".review-row").first().waitFor();
      assert.deepEqual(await frame(), expected);
      assert.ok(await toolbar.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
      if (width === 860) await shot("narrow");
      await source("github").click();
      await toolbar.locator("[data-slot=toggle-group-item]").last().click();
      await empty.waitFor();
      assert.deepEqual(await frame(), expected);
      if (width === 700) await shot("compact");
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await source("gitlab").click();
    await viewsFor("MR");
    assert.equal(requests.at(-1).action, "all");
    emptyAssigned = true;
    await checkAssigned("GitLab");
    emptyAssigned = false;
    await mine.click();
    await refresh.click();
    await page.getByText(/Issue all$/).first().waitFor();
    await shot("gitlab-issues");
    await checkIssueList("gitlab");
    await checkLongList();
    await source("jira").click();
    await header.getByRole("combobox", { name: /^Jira site$|^Сайт Jira$/ }).click();
    await page.getByRole("option", { name: /All Jira sites|Все сайты Jira/ }).click();
    await page.getByRole("button", { name: /Load more|Загрузить ещё/ }).click();
    await card(42).waitFor();
    assert.equal(await card(41).count(), 1);
    await header.getByRole("button", { name: /New Jira issue|Новая задача Jira/ }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("combobox", { name: /^Project$|^Проект$/ }).click();
    await page.getByRole("option", { name: /Secondary/ }).click();
    await dialog.locator("input").first().fill("Cross-site test");
    await dialog.getByRole("button", { name: /^Create issue$|^Создать задачу$/ }).click();
    await dialog.waitFor({ state: "hidden" });
    assert.equal(created.siteId, "second");
    assert.equal(created.create.projectId, "21");
    await page.route("**/api/integrations/status", (r) =>
      r.fulfill({
        json: {
          github: { status: "not-installed" },
          gitlab: { status: "not-installed" },
          jira: { connected: false, sites: [] },
        },
      }),
    );
    await page.goto(preview.url + "/#screen=settings&sec=integrations");
    await page
      .getByRole("button", { name: /^Add token$|^Добавить токен$/ })
      .first()
      .click();
    await page.locator('input[type="password"]').last().waitFor();
    await shot("token");
    assert.deepEqual(errors, []);
    console.log(
      "Task header geometry, empty states, filters, account switch, MR diff, Jira pagination, creation and fields passed",
    );
  } catch (e) {
    const page = browser?.contexts()[0]?.pages()[0];
    if (page && process.env.TASK_SHOTS)
      await page.screenshot({ path: process.env.TASK_SHOTS + "/failure.png" });
    if (page) console.log((await page.locator("body").innerText()).slice(-900));
    throw e;
  } finally {
    await browser?.close();
    await preview.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
