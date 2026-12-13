const assert = require("node:assert/strict");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function run() {
  const preview = await startTempPreview("soviff-sidebar-activity-", process.env, { fixture: "orca-parity" });
  let browser;
  try {
    browser = await (process.env.WEBKIT ? webkit : chromium).launch();
    for (const [language, width] of [
      ["ru", 220],
      ["ru", 246],
      ["en", 272],
      ["ru", 380],
    ]) {
      const ru = language === "ru";
      const page = await browser.newPage({ viewport: { width: 1100, height: 720 } });
      page.setDefaultTimeout(5000);
      const errors = [];
      const actions = [];
      page.on("pageerror", (error) => errors.push(String(error)));
      const entries = Array.from({ length: 24 }, (_, i) => ({
        id: "activity-" + i,
        workspaceId: "pagination",
        threadId: "",
        tabId: "",
        kind: i === 1 ? "question" : i % 4 === 0 ? "failed" : "completed",
        title: i === 0 ? "Long activity title for narrow sidebar geometry" : "Activity event " + i,
        body:
          i === 0
            ? "Long event description for verifying wrapping and search in the sidebar inbox."
            : "Work completed",
        createdAt: new Date(Date.now() - i * 3600000).toISOString(),
        readAt: i % 2 === 0 ? "2026-12-01T10:00:00Z" : "",
        resolvedAt: "",
      }));
      await page.route("**/api/activity/list", (route) => route.fulfill({ json: entries }));
      await page.route("**/api/activity/change", (route) => {
        actions.push(route.request().postDataJSON());
        return route.fulfill({ json: true });
      });
      const settings = await page.request.post(preview.url + "/api/settings/set", {
        data: {
          patch: { uiLanguage: language, themeMode: width === 220 ? "light" : "dark", darkTheme: "dark" },
        },
      });
      assert.ok(settings.ok());
      await page.addInitScript((w) => localStorage.setItem("hk-sidebar-w", String(w)), width);
      await page.goto(preview.url + "/#screen=workspaces&ws=pagination");
      const button = (name) => page.getByRole("button", { name, exact: true });
      const menu = page.locator(".ws-filter");
      const toggle = button(ru ? "Показать или скрыть боковую панель" : "Toggle sidebar");
      const projects = button(ru ? "Проекты" : "Projects");
      const inbox = page.locator(".ws-catalog [role=region]");
      const bar = inbox.locator(".inbox-toolbar");
      const shot = async (label) => {
        if (process.env.ACTIVITY_SHOTS)
          await page.screenshot({
            path: process.env.ACTIVITY_SHOTS + "/" + label + "-" + language + "-" + width + ".png",
            animations: "disabled",
          });
      };
      async function openInbox() {
        await menu.click();
        await page
          .getByRole("menuitem", { name: ru ? "Активность в боковой панели" : "Show activity in sidebar" })
          .click();
        await page.getByText(ru ? "Входящие" : "Activity inbox", { exact: true }).waitFor();
        await inbox.getByText("Activity event 1", { exact: true }).waitFor();
        await page.evaluate(() => document.fonts.ready);
      }
      async function fits() {
        const clipped = await inbox.evaluate((root) => {
          const box = root.getBoundingClientRect();
          return [...root.querySelectorAll(".inbox-toolbar button, input, .activity-actions button, time")]
            .filter((child) => {
              const r = child.getBoundingClientRect();
              return (
                r.width > 0 &&
                (r.left < box.left || r.right > box.right || child.clientWidth < child.scrollWidth - 1)
              );
            })
            .map((child) => child.outerHTML.slice(0, 180));
        });
        assert.deepEqual(clipped, [], "Inbox controls at " + width + "px");
      }
      await openInbox();
      await page.mouse.move(0, 0);
      await page.locator('[data-workspace-layout="pagination"]').waitFor();
      await fits();
      await shot("inbox");
      await bar.getByRole("checkbox").click();
      await fits();
      await bar.getByRole("button", { name: ru ? "Выбрать по" : "Select by" }).click();
      await page.getByRole("menuitem", { name: /Unread|Непрочитанные/ }).click();
      await bar.getByRole("button", { name: ru ? "Отметить прочитанным" : "Mark as read" }).click();
      await bar.getByRole("button", { name: ru ? "Поиск по событиям" : "Search activity" }).click();
      await bar.getByRole("textbox").fill("event 23");
      await inbox.getByText("Activity event 23", { exact: true }).waitFor();
      assert.equal(actions[0].action, "read");
      assert.deepEqual(
        actions[0].ids,
        entries.filter((entry) => !entry.readAt).map((entry) => entry.id),
      );
      await fits();
      await bar.getByRole("textbox").press("Escape");
      await button(ru ? "К проектам" : "Back to projects").click();
      await openInbox();
      await toggle.click();
      await page.locator(".col-side[data-folded]").waitFor();
      await toggle.click();
      await inbox.waitFor();
      await button(ru ? "Активность" : "Activity").click();
      const full = page.locator(".activity-page");
      await full.waitFor();
      await inbox.waitFor({ state: "hidden" });
      await full.getByText("Activity event 3", { exact: true }).click();
      await full.locator(".activity-detail").getByText("Activity event 3").waitFor();
      await page.mouse.move(0, 0);
      await shot("page");
      await full.getByRole("button", { name: ru ? "Поиск по событиям" : "Search activity" }).click();
      const search = full.getByRole("searchbox");
      await search.fill("Activity event 22");
      await button(ru ? "Показать прочитанные" : "Show read").click();
      await full.getByText("Activity event 22", { exact: true }).waitFor();
      await search.fill("Activity event 3");
      await full.locator('[data-row-id="activity-3"] [role=checkbox]').click();
      await search.fill("Activity event 23");
      await full.locator('[data-row-id="activity-23"] [role=checkbox]').click();
      const marked = page.waitForRequest((req) => req.url().endsWith("/activity/change"));
      await full
        .getByRole("button", { name: ru ? "Отметить прочитанным" : "Mark as read", exact: true })
        .click();
      assert.deepEqual((await marked).postDataJSON().ids, ["activity-23"]);
      await projects.click();
      await full.waitFor({ state: "hidden" });
      await menu.waitFor();
      assert.deepEqual(errors, []);
      await page.close();
    }
    console.log("Sidebar activity controls, selection, search, collapsed sidebar and page navigation passed");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
