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
      return route.fulfill({ json: issues(req.provider) });
    });
    await page.route("**/api/hosted/inbox/issue", (route) => {
      const req = route.request().postDataJSON();
      return route.fulfill({ json: issues(req.provider).find((row) => row.number === req.offset) });
    });
    function issues(provider) {
      return [
        {
          provider,
          projectId: "",
          repo: "stormhop/kurlo",
          number: 87,
          id: "#87",
          kind: "Issue",
          state: "open",
          title: "Наследование скриптов в коллекции",
          body,
          url: `https://${provider === "GitLab" ? "gitlab.com" : "github.com"}/stormhop/kurlo/issues/87`,
          updated: "2026-12-11T12:00:00Z",
          labels: ["bug", "collections", "scripts"],
          labelColors: { bug: "d73a4a", collections: "0075ca", scripts: "8957e5" },
          assignees: ["alex"],
          author: "maria",
        },
        {
          provider,
          projectId: "",
          repo: "stormhop/kurlo",
          number: 88,
          id: "#88",
          kind: "Issue",
          state: "closed",
          title: "Задача без описания",
          body: "",
          url: `https://${provider === "GitLab" ? "gitlab.com" : "github.com"}/stormhop/kurlo/issues/88`,
          updated: "2026-12-11T11:00:00Z",
          labels: [],
          assignees: [],
          author: "alex",
        },
      ];
    }
    let failGitLabComments = true;
    const reactions = { "": [{ name: "HEART", count: 2, mine: false }], maria: [], alex: [{ name: "EYES", count: 1, mine: true }] };
    const note = (id, body, created) => ({ id, author: id, body, created, reactions: reactions[id] });
    await page.route("**/api/hosted/inbox/issue/discussion", (route) => {
      const req = route.request().postDataJSON();
      calls.push(req);
      if (req.provider === "GitLab" && failGitLabComments) {
        failGitLabComments = false;
        return route.fulfill({ status: 503, json: { error: "Comments unavailable" } });
      }
      return route.fulfill({
        json: {
          reactions: reactions[""],
          comments:
            req.offset === 88
              ? []
              : [
                  note("maria", "Проверил на коллекции с несколькими вложенными папками.", "2026-12-10T10:00:00Z"),
                  note("alex", "Добавил архив с минимальным примером.", "2026-12-11T10:00:00Z"),
                ],
        },
      });
    });
    await page.route("**/api/hosted/inbox/issue/react", (route) => {
      const { id, action, text } = route.request().postDataJSON();
      calls.push({ react: [id, action, text] });
      const list = reactions[id].filter((item) => item.name !== text);
      const current = reactions[id].find((item) => item.name === text)?.count ?? 0;
      const count = current + (action === "add" ? 1 : -1);
      reactions[id] = count ? [...list, { name: text, count, mine: action === "add" }] : list;
      return route.fulfill({ json: reactions[id] });
    });
    await page.request.post(preview.url + "/api/settings/set", { data: { patch: { uiLanguage: language } } });
    await connectSpaces(preview.url, { GitHub: "personal", GitLab: "work" });
    await page.goto(preview.url + "/#screen=tasks");
    await chooseSource(page, "github");
    await page
      .locator('[data-slot="toggle-group-item"]')
      .filter({ hasText: /^Issues$/ })
      .click();

    const row = page.locator(".issue-rows [role=button]").filter({ hasText: "Наследование скриптов в коллекции" });
    await row.click();
    const dialog = page.locator(".issue-detail");
    await dialog.waitFor();
    assert.match(page.url(), /screen=issue&source=GitHub&repo=stormhop%2Fkurlo&number=87/);
    assert.equal(await page.getByRole("dialog").count(), 0, "an issue opens as a page");
    await dialog.locator(".issue-description table").waitFor({ state: "attached" });
    await dialog.getByRole("checkbox").waitFor();
    assert.equal(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), true);
    assert((await dialog.locator(".issue-description pre").count()) >= 2);
    assert((await dialog.locator(".issue-description h3").count()) >= 2);
    assert.equal(await dialog.getByRole("checkbox").count(), 1);
    await dialog.getByRole("link", { name: "Func-Inherit-Test.zip" }).waitFor();
    for (const heading of ["Шаги для воспроизведения", "Ожидаемый результат", "Proposed solution"]) {
      await dialog.locator(".issue-outline").getByRole("button", { name: heading }).click();
      await page.waitForFunction(() => document.querySelector(".issue-detail .review-scroll")?.scrollTop > 0);
    }
    await dialog.locator(".review-scroll").evaluate((el) => (el.scrollTop = 0));
    const own = dialog.locator(".issue-description .pull-reactions");
    const heart = own.locator('.gl-reaction[data-reaction="HEART"]');
    assert.match(await heart.innerText(), /2$/);
    assert.equal(await heart.getAttribute("aria-pressed"), "false");
    await heart.click();
    await own.locator('.gl-reaction[data-reaction="HEART"][aria-pressed="true"]').filter({ hasText: "3" }).waitFor();
    await heart.click();
    await own.locator('.gl-reaction[data-reaction="HEART"][aria-pressed="false"]').filter({ hasText: "2" }).waitFor();
    const comment = dialog.locator('[data-comment="maria"]');
    await comment.getByRole("button", { name: "Add reaction" }).click();
    await page.locator('.gl-reaction-menu [data-reaction="ROCKET"]').click();
    await comment.locator('.gl-reaction[data-reaction="ROCKET"][aria-pressed="true"]').filter({ hasText: "1" }).waitFor();
    await dialog.locator('[data-comment="alex"] .gl-reaction[data-reaction="EYES"]').click();
    await dialog.locator('[data-comment="alex"] .gl-reaction').waitFor({ state: "detached" });
    assert.deepEqual(calls.filter((call) => call.react).map((call) => call.react), [
      ["", "add", "HEART"], ["", "remove", "HEART"], ["maria", "add", "ROCKET"], ["alex", "remove", "EYES"],
    ]);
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
          el.querySelector(".review-scroll").scrollWidth <=
          el.querySelector(".review-scroll").clientWidth + 1,
      }));
      assert.deepEqual(overflow, { dialog: true, content: true });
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
    await dialog.locator(".review-scroll").evaluate((el) => (el.scrollTop = 0));
    const header = dialog.locator(".review-heading");
    await header.getByRole("button", { name: /Copy URL|Копировать URL/ }).waitFor();
    await dialog
      .locator(".issue-description .task-issue-markdown button")
      .filter({ has: page.locator("svg") })
      .first()
      .waitFor();
    await screenshot("narrow-top", 720);
    await screenshot("compact", 520);
    await page.setViewportSize({ width: 1440, height: 900 });
    await dialog
      .locator(".issue-outline")
      .getByRole("button", { name: "Шаги для воспроизведения" })
      .click();
    await dialog
      .locator('.issue-outline [aria-current="location"]')
      .filter({ hasText: "Шаги для воспроизведения" })
      .waitFor();
    await screenshot("middle", 1440);
    const scroll = dialog.locator(".review-scroll");
    await scroll.evaluate((el) => (el.scrollTop = el.scrollHeight));
    await screenshot("wide-bottom", 1440);
    await page.setViewportSize({ width: 720, height: 760 });
    await scroll.evaluate((el) => (el.scrollTop = el.scrollHeight));
    await screenshot("narrow-bottom", 720);
    await header.getByRole("button", { name: "Chat", exact: true }).waitFor();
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
      header.getByRole("button", { name: "Open #87 in GitHub" }).click(),
    ]);
    assert(calls.some((call) => call.action === "open-link" && /issues\/87/.test(call.text)));
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.reload();
    await dialog.getByRole("heading", { name: /Наследование скриптов/ }).waitFor();
    await header.getByRole("button", { name: "Back", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    await row.waitFor();
    const search = page.getByRole("textbox", { name: /Search issues/ }).or(page.locator(".gl-search input")).first();
    await search.fill("Наследование");
    await page.waitForResponse("**/api/hosted/inbox/issues");
    await row.click();
    await dialog.waitFor();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    assert.equal(await search.inputValue(), "Наследование", "the list keeps its search after Back");
    await page.waitForFunction(() => document.activeElement?.textContent.includes("Наследование скриптов"));
    await search.fill("");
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
    const emptyDialog = page.locator(".issue-detail");
    await emptyDialog.waitFor();
    await emptyDialog.getByText(/Описание не добавлено|No description provided/).waitFor();
    await emptyDialog
      .locator(".review-heading")
      .getByText("Closed", { exact: true })
      .waitFor();
    await screenshot("empty", 1440);
    await emptyDialog.getByText(/Комментариев пока нет|No comments/).waitFor();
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
