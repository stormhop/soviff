const { demoActivity } = require("./lib/activity.cjs");
const assert = require("node:assert/strict");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function run() {
  const preview = await startTempPreview("soviff-sidebar-activity-", process.env, { fixture: "demo" });
  let browser;
  try {
    browser = await (process.env.WEBKIT ? webkit.launch() : chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] }));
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
        workspaceId: "retry-checks",
        threadId: "",
        tabId: "",
        kind: i === 1 ? "question" : i % 4 === 0 ? "failed" : "completed",
        title: i === 0 ? "Long activity title for narrow sidebar geometry" : "Activity event " + i,
        body:
          i === 0 || i === 2
            ? "Long event description for verifying wrapping and search in the sidebar inbox."
            : "Work completed",
        createdAt: new Date(Date.now() - i * 3600000).toISOString(),
        readAt: i % 2 === 0 ? "2026-12-01T10:00:00Z" : "",
        resolvedAt: "",
      }));
      if (width === 220) {
        for (let i = 0; i < 100; i++) {
          entries.push({
            ...entries[1],
            id: "waiting-" + i,
            threadId: "chat-" + i,
            title: "Pending question " + i,
            createdAt: new Date(Date.now() - (24 + i) * 3600000).toISOString(),
          });
        }
      }
      demoActivity(preview, entries);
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
      const toggle = button(ru ? "Показать или скрыть боковую панель" : "Toggle sidebar");
      const inbox = page.locator(".inbox-screen .inbox-feed");
      const bar = inbox.locator(".inbox-toolbar");
      const checkScrollbar = async (selector) => {
        const area = page.locator(selector);
        await area.waitFor();
        const { style, width, gutter } = await area.evaluate((el) => {
          const css = getComputedStyle(el);
          return {
            style: [css.overflowY, css.scrollbarGutter, css.scrollbarWidth, css.overscrollBehaviorY],
            width: el.clientWidth,
            gutter: el.offsetWidth - el.clientWidth,
          };
        });
        assert.deepEqual(style, ["scroll", "stable", "auto", "none"], selector);
        if (!process.env.WEBKIT) assert.equal(gutter, 11, selector + " must use the shared scrollbar");
        return width;
      };
      const shot = async (label) => {
        if (process.env.ACTIVITY_SHOTS)
          await page.screenshot({
            path: process.env.ACTIVITY_SHOTS + "/" + label + "-" + language + "-" + width + ".png",
            animations: "disabled",
          });
      };
      const rail = page.locator(".ws-sidebar");
      const panel = (name) => rail.getByRole("button", { name, exact: true });
      async function openInbox() {
        await panel(ru ? "Входящие" : "Activity inbox").click();
        await page.locator(".inbox-screen .section-header h1", { hasText: ru ? "Входящие" : "Activity inbox" }).waitFor();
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
      if (width === 220) {
        assert.deepEqual(await rail.locator(".ws-nav .dock-count[data-waiting]").allTextContents(), ["99+"]);
        assert.deepEqual(await inbox.locator(".inbox-tabs .inbox-wait, .inbox-tabs .inbox-count").allTextContents(), ["112", "101"]);
      }
      const clippedLabels = await rail.locator(".ws-nav .ws-nav-row > span").evaluateAll((labels) =>
        labels.filter((label) => label.clientWidth < label.scrollWidth - 1).map((label) => label.innerText));
      assert.deepEqual(clippedLabels, [], "Footer at " + width + "px");
      await page.mouse.move(0, 0);
      assert.match(page.url(), /screen=inbox/);
      await page.locator(".ws-scroll").waitFor();
      await fits();
      await shot("inbox");
      const listWidth = await checkScrollbar(".inbox-scroll");
      assert.ok(await inbox.locator(".inbox-scroll").evaluate((el) => el.scrollHeight > el.clientHeight));
      const question = inbox.locator('[data-activity-inbox-key="activity-1"]');
      await question.hover();
      assert.equal(await question.locator("[data-inbox-pick]").count(), 0);
      assert.equal(await question.locator(".inbox-row-actions").count(), 0);
      await question.locator(".inbox-row").click();
      await page.locator(".inbox-detail-approval input").waitFor();
      const backToList = page.locator(".inbox-detail-back");
      if (await backToList.isVisible()) await backToList.click();
      for (const id of ["activity-0", "activity-2", "activity-3"]) {
        const row = inbox.locator('[data-activity-inbox-key="' + id + '"]');
        await row.hover();
        await row.getByRole("button", { name: ru ? "Очистить" : "Clear", exact: true }).waitFor();
        const pick = row.locator("[data-inbox-pick]");
        const icon = row.locator("[role=button] svg, [role=button] img").first();
        const pickOpacity = () => pick.evaluate((el) => getComputedStyle(el).opacity);
        assert.equal(await pickOpacity(), "0");
        assert.ok(await icon.isVisible());
        await pick.hover();
        assert.equal(await pickOpacity(), "1");
        assert.ok(!(await icon.isVisible()));
        await page.mouse.move(0, 0);
        await page.keyboard.press("Tab");
        await pick.getByRole("checkbox").focus();
        assert.equal(await pickOpacity(), "1");
        assert.ok(!(await icon.isVisible()));
        await pick.getByRole("checkbox").evaluate((el) => el.blur());
        await row.locator("time").locator("..").hover();
        const covered = await row.evaluate((root) => {
          const actions = [...root.querySelectorAll(":scope > span button")].map((el) => el.getBoundingClientRect());
          const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
          const hits = [];
          while (walker.nextNode()) {
            const parent = walker.currentNode.parentElement;
            if (getComputedStyle(parent).visibility === "hidden") continue;
            const own = parent.getBoundingClientRect();
            const range = document.createRange();
            range.selectNodeContents(walker.currentNode);
            for (const text of range.getClientRects()) {
              const right = Math.min(text.right, own.right);
              if (actions.some((box) => box.left < right && box.right > text.left && box.top < text.bottom && box.bottom > text.top))
                hits.push(parent.textContent);
            }
          }
          return hits;
        });
        assert.deepEqual(covered, [], "Row actions cover text at " + width + "px");
      }
      await shot("inbox-hover");
      await page.mouse.move(0, 0);
      await bar.getByRole("checkbox").click();
      await fits();
      await bar.getByRole("button", { name: ru ? "Выбрать по" : "Select by" }).click();
      await page.getByRole("menuitem", { name: /Unread|Непрочитанные/ }).click();
      await bar.getByRole("button", { name: ru ? "Отметить прочитанным" : "Mark as read" }).click();
      await page.keyboard.press("ControlOrMeta+f");
      await bar.locator("input:focus").waitFor();
      await bar.getByRole("textbox").fill("event 23");
      await inbox.getByText("Activity event 23", { exact: true }).waitFor();
      assert.equal(await checkScrollbar(".inbox-scroll"), listWidth, "Filtering must preserve the list width");
      assert.equal(actions[0].action, "read");
      assert.deepEqual(
        actions[0].ids,
        entries.slice(0, 20).filter((entry) => !entry.readAt && entry.kind !== "question").map((entry) => entry.id),
      );
      await fits();
      await bar.getByRole("textbox").press("Escape");
      await panel(ru ? "Входящие" : "Activity inbox").click();
      await page.locator('[data-workspace-layout="pagination"]').waitFor();
      await inbox.waitFor({ state: "detached" });
      await openInbox();
      await toggle.click();
      await page.locator(".ws-catalog").waitFor({ state: "detached" });
      assert.equal((await page.locator(".col-side").boundingBox()).width, 0);
      await toggle.click();
      await inbox.waitFor();
      assert.match(page.url(), /screen=inbox/);
      await page.setViewportSize({ width: 1400, height: 720 });
      await checkScrollbar(".inbox-screen .inbox-scroll");
      await checkScrollbar(".inbox-details-scroll");
      await shot("inbox-expanded");
      assert.deepEqual(errors, []);
      await page.close();
    }
    console.log("Sidebar activity controls, selection, search and collapsed sidebar passed");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
