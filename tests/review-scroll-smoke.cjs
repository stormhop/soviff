const { connectSpaces, splitReviews } = require("./lib/task-navigation.cjs");
const assert = require("node:assert/strict");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function run() {
  const preview = await startTempPreview("soviff-review-scroll-", process.env, { fixture: "demo" });
  let browser;
  try {
    browser = await (process.env.WEBKIT ? webkit : chromium).launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.stack || String(error)));
    const language = process.env.TASK_LANGUAGE || "ru";
    await connectSpaces(preview.url, { GitLab: "work", GitHub: "personal" });
    await page.route("**/api/integrations/jira/status", (route) =>
      route.fulfill({ json: { connected: false, sites: [] } }),
    );
    await page.route("**/api/integrations/accounts", (route) =>
      route.fulfill({
        json: {
          accounts: [
            { id: "work", login: "alex", host: "gitlab.example.test", provider: "GitLab" },
            { id: "personal", login: "alex", host: "github.com", provider: "GitHub" },
          ],
        },
      }),
    );
    await page.route("**/api/hosted/source", (route) => route.fulfill({ json: "GitLab" }));
    await page.route("**/api/hosted/inbox", (route) => {
      const request = route.request().postDataJSON();
      return route.fulfill({
        json: [
          {
            provider: request.provider,
            projectId: "",
            repo: "effective/configuration-manager",
            number: 139,
            id: "!139",
            kind: "MR",
            state: "Open",
            title: "EFA-10223: Обновление компонентов",
            body: "Обновление компонентов и проверка конфигурации.",
            url: "https://gitlab.example.test/effective/configuration-manager/-/merge_requests/139",
            updated: "2026-12-11T12:00:00Z",
            labels: ["deploy"],
            assignees: ["alex"],
            author: "maria",
            checks: "SUCCESS",
            openThreads: 1,
          },
          ...Array.from({ length: 1199 }, (_, i) => ({
            provider: request.provider,
            projectId: "",
            repo: "effective/configuration-manager",
            number: i + 140,
            id: "!" + (i + 140),
            kind: "MR",
            state: "Open",
            title: "Configuration update " + (i + 140),
            url: "https://gitlab.example.test/effective/configuration-manager/-/merge_requests/" + (i + 140),
            updated: "2026-12-10T12:00:00Z",
            author: "alex",
          })),
        ],
      });
    });
    await page.route("**/api/hosted/inbox/detail", (route) =>
      route.fulfill({
        json: {
          headRefName: "release/18.0",
          approvals: 1,
          reviewers: ["alex"],
          checks: [{ name: "CI", status: "passed" }],
          comments: [
            {
              id: "thread-139",
              path: "src/generated/payload.ts",
              context: "Line 4324",
              line: 4324,
              text: "maria: Пожалуйста, сохрани проверку для нового поля.",
              messages: [
                {
                  author: "maria",
                  body: "Пожалуйста, сохрани проверку для нового поля.",
                  createdAt: "2026-12-11T12:00:00Z",
                },
                {
                  author: "alex",
                  body: "Добавил проверку и сохранил существующий маршрут обработки.",
                  createdAt: "2026-12-11T12:30:00Z",
                },
              ],
            },
          ],
        },
      }),
    );
    await page.route("**/api/terminal/open-link", (route) => route.fulfill({ json: true }));
    await page.request.post(preview.url + "/api/settings/set", { data: { patch: { uiLanguage: language } } });
    await page.addInitScript(() => localStorage.setItem("soviff.tasks.provider.v1", "GitLab"));
    await page.goto(preview.url + "/#screen=tasks");
    await page.locator('[data-task-source="gitlab"]').click();
    await splitReviews(page);
    await page.locator(".review-row").first().waitFor();
    const queue = page.locator(".review-queue");
    await queue.hover();
    await page.mouse.wheel(0, 100000);
    await queue.getByText("Configuration update 1338", { exact: true }).waitFor();
    assert.ok((await queue.locator(".review-row").count()) < 70);
    await queue.evaluate((el) => { el.scrollTop = 0; });
    await queue.locator("[aria-current=true]").focus();
    await page.keyboard.press("ArrowDown");
    await queue.locator('.review-row:focus[aria-current="true"]').filter({ hasText: "Configuration update 140" }).waitFor();
    await page.keyboard.press("ArrowUp");
    await queue.locator('.review-row:focus[aria-current="true"]').filter({ hasText: "!139" }).waitFor();
    await page.getByText("Пожалуйста, сохрани проверку для нового поля.").waitFor();
    assert.equal(await page.locator(".review-thread .review-message").count(), 2);
    await page.locator(".review-detail").waitFor();
    await page.locator(".review-thread header").getByText("src/generated/payload.ts:4324").waitFor();
    if (process.env.TASK_SHOTS) {
      await page.screenshot({
        path: `${process.env.TASK_SHOTS}/${process.env.WEBKIT ? "webkit" : "chromium"}-${language}-thread.png`,
      });
    }
    const width = await page.locator(".review-detail").evaluate((element) => element.clientWidth);
    await page.getByRole("button", { name: /Expand|Развернуть/ }).click();
    await page.locator('.review-split[data-expanded="true"]').waitFor();
    assert.ok(await page.locator(".review-detail").evaluate((element, before) => element.clientWidth > before + 200, width));
    await page.keyboard.press("Escape");
    assert.deepEqual(errors, []);
    console.log("Review queue scrolling, keyboard navigation and expanded view passed");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
