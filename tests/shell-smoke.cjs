const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-shell-", process.env, { fixture: "orca-parity" });
  let browser;
  try {
    browser = await (process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium).launch();
    const page = await browser.newPage({ reducedMotion: "reduce", viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(preview.url);
    page.setDefaultTimeout(10000);
    const permissions = page.getByRole("button", { name: /^Permissions:/ });
    await permissions.click();
    const menu = page.getByRole("menu");
    const popup = await menu.boundingBox();
    assert.ok(popup.width > 0 && popup.x >= 0 && popup.x + popup.width <= 1440);
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "hidden" });
    const newWorkspace = page.getByRole("button", { name: "New workspace", exact: true });
    await newWorkspace.focus();
    await newWorkspace.press("Enter");
    await page.getByRole("dialog").waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    const side = page.getByRole("complementary", { name: "Workspace sidebar" });
    const dock = page.getByRole("complementary", { name: "Right sidebar" });
    await side.waitFor();
    await page.keyboard.press("Meta+b");
    await side.waitFor({ state: "hidden" });
    await page.keyboard.press("Meta+b");
    await side.waitFor();
    const initialWidth = (await side.boundingBox()).width;
    const start = await page.locator(".col-side .resizer").boundingBox();
    await page.mouse.move(start.x + start.width / 2, start.y + 100);
    await page.mouse.down();
    await page.mouse.move(start.x + 52, start.y + 100);
    await page.mouse.up();
    const width = (await side.boundingBox()).width;
    assert.ok(width > initialWidth);
    await page.reload();
    await side.waitFor();
    assert.equal((await side.boundingBox()).width, width);
    await page.keyboard.press("Meta+Alt+b");
    await dock.waitFor({ state: "hidden" });
    await page.keyboard.press("Meta+Alt+b");
    await dock.waitFor();
    const nav = side.getByRole("navigation", { name: "App navigation" });
    const titlebar = page.locator(".shell-titlebar").first();
    assert.equal(await titlebar.evaluate(bar => getComputedStyle(bar).boxShadow), "none");
    const tabs = page.locator(".workspace-tab-bar").first();
    assert.ok(Math.abs((await titlebar.boundingBox()).y - (await tabs.boundingBox()).y) <= 1);
    assert.equal(await titlebar.getByRole("button", {name: "Search"}).count(), 0);
    await nav.getByRole("button", { name: "Search", exact: true }).click();
    await page.getByRole("dialog", {name:"Jump to..."}).waitFor();
    await page.keyboard.press("Escape");
    assert.equal(await nav.getByRole("button", { name: "Automations" }).count(), 0);
    await nav.getByRole("button", { name: /^Activity/ }).click();
    await page.waitForURL(/screen=activity/);
    await nav.getByRole("button", { name: "Agents", exact: true }).click();
    await dock.getByLabel("Session scope").waitFor();
    await side.locator('[data-card=pagination]').hover();
    await page.getByRole("tooltip").getByText("ATL-42", { exact: true }).waitFor();
    await nav.getByRole("button", { name: "Tasks" }).click();
    await page.waitForURL(/screen=tasks/);
    await page.getByRole("button", {name:"Go back"}).click();
    await page.waitForURL(/screen=workspaces/);
    await page.getByRole("button", {name:"Go forward"}).click();
    await page.waitForURL(/screen=tasks/);
    await side.getByRole("button", { name: "Settings", exact: true }).click();
    await page.waitForURL(/screen=settings/);
    const settingsTitlebar = page.locator(".shell-page-title");
    await settingsTitlebar.waitFor();
    assert.equal(await settingsTitlebar.textContent(), "");
    assert.equal(await settingsTitlebar.getByRole("button").count(), 0);
    await page.getByRole("button", { name: "Back to app" }).click();
    await side.waitFor();
    await titlebar.getByRole("button", { name: "Go back" }).waitFor();
    await titlebar.getByRole("button", { name: "Go forward" }).waitFor();
    await side.getByRole("button", { name: /Paginate search results/ }).click();
    const chatActions = page.getByRole("toolbar", { name: "Chat actions" });
    await chatActions.getByRole("button", { name: "Chat settings" }).click();
    await page.getByRole("menuitemradio", { name: "Wide" }).click();
    await page.locator('[data-chat-width="wide"]').waitFor();
    await page.reload();
    await page.locator('[data-chat-width="wide"]').waitFor();
    await chatActions.getByRole("button", { name: "Chat settings" }).click();
    await page.getByRole("menuitemradio", { name: "Comfortable" }).click();
    await chatActions.getByRole("button", { name: "Split right" }).click();
    await page.getByRole("button", { name: "Close split pane" }).click();
    await chatActions.waitFor();
    for (const [width, height] of [[1440,900], [1180,800]]) {
      await page.setViewportSize({ width, height });
      for (const theme of ["dark", "light"]) {
        await page.request.post(preview.url + "/api/settings/set", { data: { patch: { themeMode: theme } } });
        await page.reload();
        await page.locator("[data-native-chat-prompt-editor]:visible").waitFor();
        await side.getByRole("button", { name: /Paginate search results/ }).waitFor();
        await page.locator(".workspace-tab-bar").first().waitFor();
        if (!await dock.isVisible()) await page.keyboard.press("Meta+Alt+b");
        await dock.waitFor();
        await page.waitForFunction(dark => document.documentElement.classList.contains("dark") === dark, theme === "dark");
        assert.ok((await page.locator(".col-main").boundingBox()).width >= 420);
        if (process.env.REVIEW_SCREENSHOTS) {
          await fs.mkdir(process.env.REVIEW_SCREENSHOTS, { recursive: true });
          await page.screenshot({ animations: "disabled", path: path.join(process.env.REVIEW_SCREENSHOTS, theme + "-" + width + "x" + height + ".png")});
        }
      }
    }
    await page.route("**/wails/runtime.js", route => route.fulfill({ contentType: "application/javascript", body: "" }));
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "platform", { value: "MacIntel" });
      Object.defineProperty(window, "webkit", { value: { messageHandlers: { external: {} } }, configurable: true });
    });
    await page.reload();
    const nativeTitlebar = page.locator('.hk-window[data-native="true"][data-os="mac"] .shell-titlebar:visible');
    await nativeTitlebar.waitFor();
    await tabs.locator('[role="tab"][aria-selected="true"]').waitFor();
    const waitForInset = width => page.waitForFunction(expected => [...document.querySelectorAll(".shell-titlebar")].some(
      el => el.getBoundingClientRect().width > 0 && getComputedStyle(el).paddingLeft === expected,
    ), width);
    await waitForInset("80px");
    const historyGeometry = () => nativeTitlebar.evaluate((bar) => {
      const { top, right } = bar.getBoundingClientRect();
      const arrow = bar.querySelector('[aria-label="Go forward"]').getBoundingClientRect();
      return { top, center: arrow.top + arrow.height / 2, gutter: right - arrow.right };
    });
    assert.deepEqual(await historyGeometry(), { top: 0, center: 22, gutter: 12 });
    const narrowHandle = await page.locator(".col-side .resizer").boundingBox();
    await page.mouse.move(narrowHandle.x + narrowHandle.width / 2, narrowHandle.y + 100);
    await page.mouse.down();
    await page.mouse.move(100, narrowHandle.y + 100);
    await page.mouse.up();
    const narrowBar = await nativeTitlebar.boundingBox();
    assert.equal(narrowBar.width, 220);
    assert.equal((await tabs.boundingBox()).x, narrowBar.x + narrowBar.width);
    const appIcon = nativeTitlebar.getByRole("img", { name: "Soviff", exact: true });
    await appIcon.evaluate((image) => image.decode());
    const iconBounds = await appIcon.boundingBox();
    assert.equal(iconBounds.width, 16);
    assert.equal(iconBounds.height, 16);
    if (process.env.REVIEW_SCREENSHOTS) {
      await page.screenshot({
        animations: "disabled",
        clip: { x: narrowBar.x, y: narrowBar.y, width: narrowBar.width + 120, height: 48 },
        path: path.join(process.env.REVIEW_SCREENSHOTS, "sidebar-narrow.png"),
      });
    }
    assert.deepEqual(await historyGeometry(), { top: 0, center: 22, gutter: 12 });
    await appIcon.hover();
    await page.getByRole("tooltip", { name: "Soviff", exact: true }).waitFor();
    await page.mouse.move(narrowBar.width, 100);
    await page.mouse.down();
    await page.mouse.move(narrowBar.width + 90, 100);
    await page.mouse.up();
    assert.equal((await nativeTitlebar.boundingBox()).width, narrowBar.width + 90);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    for (const expanded of [false, true, false]) {
      const expectedWidth = expanded ? narrowBar.width + 90 : 212;
      const frames = await nativeTitlebar.evaluate(async (bar) => {
        const toggle = bar.querySelector('[aria-label="Toggle sidebar"]');
        const strip = document.querySelector(".workspace-tab-strip");
        const anchored = [bar, bar.querySelector("img"), toggle];
        const positions = () => anchored.map((el) => el.getBoundingClientRect().left);
        const initial = positions();
        const backBefore = bar.querySelector('[aria-label="Go back"]').getBoundingClientRect().left;
        toggle.click();
        const samples = [];
        const started = performance.now();
        do {
          await new Promise((resolve) => requestAnimationFrame(resolve));
          const bounds = bar.getBoundingClientRect();
          const backLeft = bar.querySelector('[aria-label="Go back"]').getBoundingClientRect().left;
          samples.push({
            anchored: bar.isConnected && positions().every((x, i) => Math.abs(x - initial[i]) < 0.5),
            width: Math.round(bounds.width),
            backMoved: backLeft !== backBefore,
            gap: strip.getBoundingClientRect().left - bounds.right,
          });
        } while (performance.now() - started < 250);
        return samples;
      });
      assert.ok(
        frames.every((frame) => frame.anchored && frame.width === expectedWidth && frame.backMoved && frame.gap >= -0.5 && frame.gap <= 1),
        JSON.stringify(frames),
      );
      assert.equal(await nativeTitlebar.getByRole("button", { name: "Toggle sidebar" }).getAttribute("aria-expanded"), String(expanded));
    }
    await side.waitFor({state: "hidden"});
    await waitForInset("80px");
    assert.deepEqual(await historyGeometry(), { top: 0, center: 22, gutter: 12 });
    if (process.env.REVIEW_SCREENSHOTS) {
      await page.screenshot({ animations: "disabled", path: path.join(process.env.REVIEW_SCREENSHOTS, "sidebar-collapsed.png") });
    }
    await page.evaluate(() => { document.documentElement.dataset.fullscreen = "true"; });
    await waitForInset("8px");
    assert.deepEqual(await historyGeometry(), { top: 0, center: 22, gutter: 12 });
    await page.evaluate(() => { document.documentElement.dataset.fullscreen = "false"; });
    await waitForInset("80px");
    assert.deepEqual(errors, []);
    console.log("Shell smoke passed");
  } finally {
    await browser?.close();
    await preview.close();
  }
}
smoke().catch(error => { console.error(error); process.exitCode = 1; });
