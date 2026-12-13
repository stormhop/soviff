const assert = require("node:assert/strict");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

const longLine = "  const payload = " + JSON.stringify({ value: "x".repeat(1800) }) + ";";
const firstPatch = [
  "@@ -1,3 +1,4205 @@ function createPayload() {",
  " export function createPayload() {",
  "-  return { ready: false }",
  "+  const ready = true",
  "+  " + longLine,
  "+  return { ready }",
  " }",
  ...Array.from({ length: 4200 }, (_, i) => `+  const generatedField${i} = ${i}`),
  "@@ -120,22 +4322,23 @@ function finishPayload() {",
  "   return payload",
  "+  validate(payload)",
  "   finalize(payload)",
  ...Array.from({ length: 19 }, (_, i) => `   preserveExistingState(payload, ${i})`),
  "   return existingState",
].join("\n");
const secondPatch = [
  "@@ -1,37 +1,37 @@",
  ...Array.from({ length: 36 }, (_, i) => ` unchanged line ${i + 1}`),
  "-export const oldValue = false",
  "+export const selectedValue = true",
].join("\n");

async function run() {
  const preview = await startTempPreview("soviff-review-scroll-", process.env, { fixture: "orca-parity" });
  let browser;
  try {
    browser = await (process.env.WEBKIT ? webkit : chromium).launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.stack || String(error)));
    const language = process.env.TASK_LANGUAGE || "ru";
    const files = [
      { path: "src/generated/payload.ts", patch: firstPatch },
      { path: "tests/payload.spec.ts", patch: secondPatch },
      { path: "docs/review-notes.md", patch: "@@ -1 +1,2 @@\n Notes\n+Updated review notes" },
    ];
    await page.route("**/api/integrations/jira/status", (route) =>
      route.fulfill({ json: { connected: false, sites: [] } }),
    );
    await page.route("**/api/integrations/accounts", (route) =>
      route.fulfill({
        json: {
          active: { GitLab: "work", GitHub: "personal" },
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
    await page.route("**/api/hosted/inbox/diff", (route) => route.fulfill({ json: files }));
    await page.route("**/api/terminal/open-link", (route) => route.fulfill({ json: true }));
    await page.request.post(preview.url + "/api/settings/set", { data: { patch: { uiLanguage: language } } });
    await page.addInitScript(() => localStorage.setItem("soviff.tasks.provider.v1", "GitLab"));
    await page.goto(preview.url + "/#screen=tasks");
    await page.locator('[data-task-source="gitlab"]').click();
    await page.locator('[data-slot="toggle-group-item"]').filter({ hasText: /^MR$/ }).click();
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
    const discussionLink = page
      .locator(".review-thread header button")
      .filter({ hasText: "src/generated/payload.ts" })
      .first();
    await discussionLink.waitFor();
    if (process.env.TASK_SHOTS) {
      await page.screenshot({
        path: `${process.env.TASK_SHOTS}/${process.env.WEBKIT ? "webkit" : "chromium"}-${language}-thread.png`,
      });
    }
    await discussionLink.click();
    await page.locator('.review-patch [data-highlight="true"]').waitFor();
    const jumpTarget = page.locator('.review-patch [data-highlight="true"]');
    assert.equal(await jumpTarget.count(), 1);
    assert.equal(await jumpTarget.getAttribute("data-kind"), " ");
    const jumpState = await page.locator(".review-patch").evaluate(
      (element, target) => {
        const bounds = element.getBoundingClientRect();
        const lineBounds = target.getBoundingClientRect();
        return {
          scrollTop: element.scrollTop,
          visible: lineBounds.top >= bounds.top && lineBounds.bottom <= bounds.bottom,
        };
      },
      await jumpTarget.elementHandle(),
    );
    assert(jumpState.scrollTop > 0, JSON.stringify(jumpState));
    assert(jumpState.visible, JSON.stringify(jumpState));
    const patch = page.locator(".review-patch");
    await patch.waitFor();
    assert.ok(await patch.locator(".review-line").count() < 100);
    const diagnostics = await patch.evaluate((element) => ({
      height: element.clientHeight,
      contentHeight: element.scrollHeight,
      width: element.clientWidth,
      contentWidth: element.scrollWidth,
    }));
    if (process.env.TASK_SHOTS) {
      await page.screenshot({
        path: `${process.env.TASK_SHOTS}/${process.env.WEBKIT ? "webkit" : "chromium"}-${language}-jump.png`,
      });
    }
    assert(diagnostics.contentHeight > diagnostics.height + 100, JSON.stringify(diagnostics));
    assert(diagnostics.contentWidth > diagnostics.width + 500, JSON.stringify(diagnostics));
    const scrollToEnd = async () => {
      await patch.hover();
      await page.mouse.wheel(0, 150000);
      await page.waitForFunction(() => {
        const pane = document.querySelector(".review-patch");
        const row = Array.from(pane.querySelectorAll("[data-kind]")).at(-1);
        return (
          pane.scrollTop > 0 &&
          pane.scrollHeight - pane.clientHeight - pane.scrollTop < 2 &&
          row?.textContent.includes("return existingState")
        );
      });
      const lastRow = patch.locator("[data-kind]").last();
      assert.match(await lastRow.innerText(), /return existingState/);
      assert.equal(await lastRow.getAttribute("data-kind"), " ");
      assert(
        await lastRow.evaluate(
          (el) =>
            el.getBoundingClientRect().bottom <=
            el.closest(".review-patch").getBoundingClientRect().bottom + 1,
        ),
      );
    };
    await scrollToEnd();
    if (process.env.TASK_SHOTS) {
      await page.screenshot({
        path: `${process.env.TASK_SHOTS}/${process.env.WEBKIT ? "webkit" : "chromium"}-${language}-bottom.png`,
      });
    }

    await page.mouse.wheel(50000, 0);
    await page.waitForFunction(() => {
      const pane = document.querySelector(".review-patch");
      return pane.scrollLeft > 0 && pane.scrollWidth - pane.clientWidth - pane.scrollLeft < 2;
    });
    assert(
      await patch
        .locator(".review-gutter")
        .last()
        .evaluate(
          (el) =>
            Math.abs(
              el.getBoundingClientRect().left - el.closest(".review-patch").getBoundingClientRect().left,
            ) < 2,
        ),
    );
    await page.locator(".review-tabs [data-slot=toggle-group-item]").first().click();
    await discussionLink.click();
    await jumpTarget.waitFor();
    assert.equal(await patch.evaluate((el) => el.scrollLeft), 0);
    assert.equal(await patch.evaluate((el) => el.scrollTop), jumpState.scrollTop);
    const next = page.getByRole("button", { name: /Next file|Следующий файл/ });
    const previous = page.getByRole("button", { name: /Previous file|Предыдущий файл/ });
    await next.click();
    await page.getByRole("region", { name: "tests/payload.spec.ts" }).waitFor();
    await page
      .locator('.review-patch [data-kind="+"]')
      .getByText(/selectedValue/)
      .waitFor();
    assert.equal(await patch.evaluate((element) => element.scrollTop), 0);
    assert.equal(await patch.evaluate((element) => element.scrollLeft), 0);
    await previous.click();
    await page.getByRole("region", { name: "src/generated/payload.ts" }).waitFor();

    const wrap = page.getByRole("button", { name: /Wrap long lines|Переносить длинные строки/ });
    assert.equal(await patch.evaluate((element) => element.scrollWidth > element.clientWidth), true);
    await wrap.click();
    await page.waitForFunction(() => {
      const element = document.querySelector(".review-patch");
      return element && element.scrollWidth <= element.clientWidth + 1;
    });
    await wrap.click();
    await page.waitForFunction(() => {
      const element = document.querySelector(".review-patch");
      return element && element.scrollWidth > element.clientWidth;
    });

    await page.getByRole("button", { name: /Expand|Развернуть/ }).click();
    await page.locator('.review-split[data-expanded="true"]').waitFor();
    await patch.evaluate((element) => {
      element.scrollTop = 0;
      element.scrollLeft = 0;
    });
    assert.equal(
      await patch.evaluate((element, width) => element.clientWidth > width + 200, diagnostics.width),
      true,
    );
    await scrollToEnd();
    if (process.env.TASK_SHOTS) {
      await page.screenshot({
        path: `${process.env.TASK_SHOTS}/${process.env.WEBKIT ? "webkit" : "chromium"}-${language}-expanded-bottom.png`,
      });
    }
    await page.keyboard.press("Escape");
    assert.deepEqual(errors, []);
    console.log("Review diff scrolling, file navigation and discussion anchors passed");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
