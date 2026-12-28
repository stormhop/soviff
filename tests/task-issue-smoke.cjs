const { chooseSource, connectSpaces } = require("./lib/task-navigation.cjs");
const assert = require("node:assert/strict");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

const body = [
  "При запуске запроса скрипты коллекции недоступны в контексте запроса. В консоли появляется ошибка:",
  "",
  "```javascript",
  "scripts = {",
  "  log: function log(text){console.log('BEFORE-' + text, pm.info.requestName, pm.collectionVariables.get('environment-name'))}",
  "}",
  "```",
  "",
  "Создаем функцию в коллекции на вкладке Tests:",
  "",
  "```javascript",
  "scripts = {",
  "  log: function log(text){console.log('AFTER-' + text, pm.info.requestName, pm.collectionVariables.get('environment-name'))}",
  "}",
  "```",
  "",
  "### Шаги для воспроизведения",
  "",
  `1. Создаем папку "test-folder" и запрос "Test" в ней.`,
  "2. В запросе на вкладках Pre-Requests и Tests добавляем вызов:",
  "",
  "```javascript",
  "scripts.log(1)",
  "```",
  "",
  "3. Запускаем запрос.",
  "",
  "### Ожидаемый результат",
  "",
  "В консоли видны логи из before и after:",
  "",
  "`BEFORE-1 AFTER-1`",
  "",
  "### Фактический результат",
  "",
  "`ReferenceError: scripts is not defined`",
  "",
  "Архив с тестами: [Func-Inherit-Test.zip](https://example.test/Func-Inherit-Test.zip)",
  "",
  "### Proposed solution",
  "",
  "Реализовать наследование скриптов коллекции аналогично Postman.",
  "",
  "### Alternatives considered",
  "",
  "_No response_",
  "",
  "### Additional context",
  "",
  "_No response_",
  "",
  "### Pre-flight checks",
  "",
  "- [x] Я проверил существующие задачи и не нашел дубликат.",
  "",
  "| Проверка | Результат |",
  "| --- | --- |",
  "| До изменения | ReferenceError |",
  "| После изменения | Скрипт доступен |",
].join("\n");

async function run() {
  const preview = await startTempPreview("soviff-task-issue-", process.env, { fixture: "demo" });
  let browser;
  try {
    browser = await (process.env.WEBKIT ? webkit : chromium).launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    const language = process.env.TASK_LANGUAGE || "ru";
    const calls = [];
    await page.addInitScript(() => {
      window.__copiedText = "";
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async (value) => {
            window.__copiedText = value;
          },
        },
      });
    });
    await page.route("**/api/integrations/jira/status", (route) =>
      route.fulfill({ json: { connected: false, sites: [] } }),
    );
    await page.route("**/api/hosted/inbox**", (route) => route.fulfill({ json: [] }));
    await page.route("**/api/terminal/open-link", async (route) => {
      calls.push({ action: "open-link", ...route.request().postDataJSON() });
      await route.fulfill({ json: true });
    });
    await page.route("**/api/integrations/accounts", (route) =>
      route.fulfill({
        json: {
          accounts: [
            { id: "personal", login: "alex", host: "github.com", provider: "GitHub" },
            { id: "work", login: "alex", host: "gitlab.com", provider: "GitLab" },
          ],
        },
      }),
    );
    await page.route("**/api/hosted/source", (route) => route.fulfill({ json: "" }));
    await page.route("**/api/hosted/inbox/issues", (route) => {
      const req = route.request().postDataJSON();
      calls.push(req);
      const rows = [
        {
          provider: req.provider,
          projectId: "",
          repo: "stormhop/kurlo",
          number: 87,
          id: "#87",
          kind: "Issue",
          state: "open",
          title: "Наследование скриптов в коллекции",
          body,
          url: `https://${req.provider === "GitLab" ? "gitlab.com" : "github.com"}/stormhop/kurlo/issues/87`,
          updated: "2026-12-11T12:00:00Z",
          labels: ["bug", "collections", "scripts"],
          labelColors: { bug: "d73a4a", collections: "0075ca", scripts: "8957e5" },
          assignees: ["alex"],
          author: "maria",
        },
        {
          provider: req.provider,
          projectId: "",
          repo: "stormhop/kurlo",
          number: 88,
          id: "#88",
          kind: "Issue",
          state: "closed",
          title: "Задача без описания",
          body: "",
          url: `https://${req.provider === "GitLab" ? "gitlab.com" : "github.com"}/stormhop/kurlo/issues/88`,
          updated: "2026-12-11T11:00:00Z",
          labels: [],
          assignees: [],
          author: "alex",
        },
      ];
      return route.fulfill({ json: rows });
    });
    let failGitLabComments = true;
    await page.route("**/api/hosted/inbox/comments", (route) => {
      const req = route.request().postDataJSON();
      calls.push(req);
      if (req.provider === "GitLab" && failGitLabComments) {
        failGitLabComments = false;
        return route.fulfill({ status: 503, json: { error: "Comments unavailable" } });
      }
      return route.fulfill({
        json:
          req.offset === 88
            ? []
            : [
                {
                  body: "Проверил на коллекции с несколькими вложенными папками.",
                  user: { login: "maria" },
                  created_at: "2026-12-10T10:00:00Z",
                },
                {
                  body: "Добавил архив с минимальным примером.",
                  user: { login: "alex" },
                  created_at: "2026-12-11T10:00:00Z",
                },
              ],
      });
    });
    await page.request.post(preview.url + "/api/settings/set", { data: { patch: { uiLanguage: language } } });
    await connectSpaces(preview.url, { GitHub: "personal", GitLab: "work" });
    await page.goto(preview.url + "/#screen=tasks");
    await chooseSource(page, "github");
    await page
      .locator('[data-slot="toggle-group-item"]')
      .filter({ hasText: /^Issues$/ })
      .click();

    await page.getByText("Наследование скриптов в коллекции").first().click();
    const dialog = page.locator(".task-issue");
    await dialog.waitFor();
    await dialog.locator(".task-issue-markdown table").waitFor({ state: "attached" });
    await dialog.getByRole("checkbox").waitFor();
    assert.equal(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), true);
    assert((await dialog.locator(".task-issue-markdown pre").count()) >= 2);
    assert((await dialog.locator(".task-issue-markdown h3").count()) >= 2);
    assert((await dialog.locator(".task-issue-markdown table").count()) === 1);
    assert.equal(await dialog.getByRole("checkbox").count(), 1);
    await dialog.getByRole("link", { name: "Func-Inherit-Test.zip" }).waitFor();
    for (const heading of ["Шаги для воспроизведения", "Ожидаемый результат", "Proposed solution"]) {
      await dialog.locator(".task-issue-outline").getByRole("button", { name: heading }).click();
      await page.waitForFunction(() => document.querySelector(".task-issue-scroll")?.scrollTop > 0);
    }
    await dialog.locator(".task-issue-scroll").evaluate((el) => (el.scrollTop = 0));
    const originalWidth = await dialog.evaluate((el) => el.offsetWidth);
    await dialog.getByRole("button", { name: /^Expand$|^Развернуть$/ }).click();
    await page.waitForFunction(
      (width) => document.querySelector(".task-issue")?.offsetWidth > width, originalWidth,
    );
    await dialog.getByRole("button", { name: /^Collapse$|^Свернуть$/ }).click();
    await page.waitForFunction(
      (width) => document.querySelector(".task-issue")?.offsetWidth === width, originalWidth,
    );
    const block = dialog.locator(".task-issue-code").first();
    const wrap = block.getByRole("button", { name: /Wrap long lines|Переносить длинные строки/ });
    const codeOverflows = () => block.locator("pre").evaluate((el) => el.scrollWidth > el.clientWidth + 1);
    assert.equal(await codeOverflows(), false);
    await wrap.click();
    assert.equal(await codeOverflows(), true);
    await wrap.click();
    assert.equal(await codeOverflows(), false);
    const copyCode = block.getByRole("button", { name: /Copy code|Копировать код/ });
    await copyCode.click();
    assert.match(await page.evaluate(() => window.__copiedText), /scripts =/);
    const screenshot = async (name, width) => {
      await page.setViewportSize({ width, height: width < 1000 ? 760 : 900 });
      const overflow = await dialog.evaluate((el) => ({
        dialog: el.scrollWidth <= el.clientWidth + 1,
        content:
          el.querySelector(".task-issue-scroll").scrollWidth <=
          el.querySelector(".task-issue-scroll").clientWidth + 1,
        footer:
          el.querySelector(".task-issue-footer").scrollWidth <=
          el.querySelector(".task-issue-footer").clientWidth + 1,
      }));
      assert.deepEqual(overflow, { dialog: true, content: true, footer: true });
      await page.mouse.move(0, 0);

      if (!process.env.TASK_SHOTS) return;
      for (const theme of ["dark", "light", "catppuccin-mocha"]) {
        await page.evaluate((t) => {
          document.documentElement.dataset.theme = t;
          document.documentElement.classList.toggle("dark", t !== "light");
        }, theme);
        await page.waitForTimeout(150);
        await dialog.screenshot({ path: `${process.env.TASK_SHOTS}/${name}-${language}-${theme}.png` });
      }
    };
    if (process.env.TASK_SHOTS) await copyCode.waitFor();
    await screenshot("wide-top", 1440);
    await dialog.locator(".task-issue-scroll").evaluate((el) => (el.scrollTop = 0));
    const header = dialog.locator(".task-issue-header");
    await header.getByRole("button", { name: /Copy URL|Копировать URL/ }).waitFor();
    await dialog
      .locator(".task-issue-markdown button")
      .filter({ has: page.locator("svg") })
      .first()
      .waitFor();
    await screenshot("narrow-top", 720);
    await screenshot("compact", 520);
    await page.setViewportSize({ width: 1440, height: 900 });
    await dialog
      .locator(".task-issue-outline")
      .getByRole("button", { name: "Шаги для воспроизведения" })
      .click();
    await dialog
      .locator('.task-issue-outline [aria-current="location"]')
      .filter({ hasText: "Шаги для воспроизведения" })
      .waitFor();
    await screenshot("middle", 1440);
    const scroll = dialog.locator(".task-issue-scroll");
    await scroll.evaluate((el) => (el.scrollTop = el.scrollHeight));
    await screenshot("wide-bottom", 1440);
    await page.setViewportSize({ width: 720, height: 760 });
    await scroll.evaluate((el) => (el.scrollTop = el.scrollHeight));
    await screenshot("narrow-bottom", 720);
    const footer = dialog.locator(".task-issue-footer");
    await footer.getByRole("button", { name: /Open in browser|Открыть в браузере/ }).waitFor();
    await footer.getByRole("button", { name: "Chat", exact: true }).waitFor();
    assert.equal(await footer.getByRole("button", { name: /workspace/i }).count(), 0);
    await header.getByRole("button", { name: /Copy URL|Копировать URL/ }).click();
    assert.match(await page.evaluate(() => window.__copiedText), /github.com\/stormhop\/kurlo\/issues\/87/);
    await Promise.all([
      page.waitForResponse("**/api/terminal/open-link"),
      dialog.getByRole("link", { name: "Func-Inherit-Test.zip" }).click(),
    ]);
    assert(
      calls.some(
        (call) => call.action === "open-link" && call.text === "https://example.test/Func-Inherit-Test.zip",
      ),
    );
    await Promise.all([
      page.waitForResponse("**/api/terminal/open-link"),
      footer.getByRole("button", { name: /Open in browser|Открыть в браузере/ }).click(),
    ]);
    assert(calls.some((call) => call.action === "open-link" && /issues\/87/.test(call.text)));
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    await chooseSource(page, "gitlab-issues");
    await page.getByText("Наследование скриптов в коллекции").first().click();
    await dialog.getByRole("alert").filter({ hasText: "Comments unavailable" }).waitFor();
    await dialog.getByRole("button", { name: /Retry|Повторить/ }).click();
    await dialog.getByText("Добавил архив с минимальным примером.").waitFor();
    assert.equal(calls.at(-1).provider, "GitLab");
    assert.equal(calls.at(-1).account.siteId, "work");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    await chooseSource(page, "github");
    await page.locator('[data-slot="toggle-group-item"]').filter({ hasText: /^Issues$/ }).click();
    await page.getByText("Задача без описания").click();
    const emptyDialog = page.locator(".task-issue");
    await emptyDialog.waitFor();
    await emptyDialog.getByText(/Описание не добавлено|No description provided/).waitFor();
    await emptyDialog
      .locator(".task-issue-header")
      .getByText("Closed", { exact: true })
      .waitFor();
    await screenshot("empty", 1440);
    await emptyDialog.getByText(/Комментариев пока нет|No comments/).waitFor();
    assert.equal(
      await emptyDialog.locator(".task-issue-footer").evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      true,
    );
    await page.keyboard.press("Escape");
    assert.deepEqual(errors, []);
    console.log("GitHub and GitLab issue detail passed");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
