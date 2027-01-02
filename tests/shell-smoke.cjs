const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { connectSpaces } = require("./lib/task-navigation.cjs");

async function smoke() {
  const preview = await startTempPreview("tovvu-shell-", process.env, { fixture: "demo" });
  await connectSpaces(preview.url, { Jira: "site" });
  let browser;
  try {
    browser = await (process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium).launch();
    const page = await browser.newPage({ locale: "en-US", reducedMotion: "reduce", viewport: { width: 1440, height: 900 } });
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
    const projects = page.locator(".ws-projects-heading");
    await projects.locator(".ws-list-heading-title").filter({ hasText: "Projects" }).waitFor();
    assert.equal(await projects.locator(".ws-list-heading-title").getAttribute("aria-label"), "3 projects");
    assert.equal(await projects.locator("small").count(), 0);
    assert.equal(await page.locator(".shell-titlebar").getByRole("button", { name: "Add project" }).count(), 0);
    const addProject = projects.getByRole("button", { name: "Add project", exact: true });
    const plus = await addProject.boundingBox();
    await addProject.click();
    const projectMenu = await menu.boundingBox();
    assert.ok(projectMenu.x >= plus.x + plus.width && projectMenu.x + projectMenu.width <= 1440);
    assert.equal(await page.getByRole("menuitem", { name: /workspace|worktree/i }).count(), 0);
    assert.equal(await page.getByRole("menuitem", { name: "New space…" }).count(), 0, "spaces are created from the switcher");
    await page.keyboard.press("Escape");
    await page.locator(".ws-space-switcher").click();
    assert.equal(await page.getByRole("menuitem", { name: "New group…" }).count(), 0, "groups are created from the project menu");
    const newSpace = page.getByRole("menuitem", { name: "New space…", exact: true });
    await newSpace.focus();
    await newSpace.press("Enter");
    await page.getByRole("dialog").waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    const side = page.getByRole("complementary", { name: "Workspace sidebar" });
    const dock = page.getByRole("complementary", { name: "Right sidebar" });
    await side.waitFor();
    await page.keyboard.press("Meta+b");
    const catalog = side.locator(".ws-catalog");
    await catalog.waitFor({ state: "hidden" });
    await side.getByRole("button", { name: "Settings", exact: true }).waitFor({ state: "detached" });
    assert.equal(await page.locator(".col-side").evaluate(el => el.offsetWidth), 0);
    await side.getByRole("button", { name: "Toggle sidebar" }).waitFor();
    await page.keyboard.press("Meta+b");
    await catalog.waitFor();
    const initialWidth = (await side.boundingBox()).width;
    const start = await page.locator(".col-side .resizer").boundingBox();
    const scroll = await side.locator(".ws-scroll").boundingBox();
    assert.ok(scroll.x + scroll.width <= start.x);
    assert.equal(start.x + start.width / 2, initialWidth);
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
    const wide = await page.locator(".col-main").boundingBox();
    assert.equal(wide.x + wide.width, page.viewportSize().width - 8);
    await page.keyboard.press("Meta+Alt+b");
    await dock.waitFor();
    const dockWidth = (await dock.boundingBox()).width;
    const divider = await page.locator(".col-dock .resizer").boundingBox();
    const dividerX = divider.x + divider.width / 2;
    await page.mouse.move(dividerX, divider.y + 100);
    await page.mouse.down();
    await page.mouse.move(dividerX - 100, divider.y + 100, { steps: 12 });
    await page.mouse.up();
    assert.equal((await dock.boundingBox()).width, dockWidth + 100);
    await page.reload();
    await dock.waitFor();
    assert.equal((await dock.boundingBox()).width, dockWidth + 100);
    await page.mouse.move(dividerX - 100, divider.y + 100);
    await page.mouse.down();
    await page.mouse.move(dividerX, divider.y + 100);
    await page.mouse.up();
    const nav = side;
    const titlebar = page.locator(".shell-titlebar").first();
    assert.equal(await titlebar.evaluate(bar => getComputedStyle(bar).boxShadow), "none");
    const tabs = page.locator(".workspace-tab-bar").first();
    const titlebarBounds = await titlebar.boundingBox();
    assert.equal(titlebarBounds.height, 52);
    assert.equal((await tabs.boundingBox()).height, 44);
    assert.equal((await tabs.boundingBox()).y, 8);
    assert.equal(titlebarBounds.y, 0);
    assert.equal(await titlebar.evaluate(el => getComputedStyle(el).paddingTop), "8px");
    assert.equal(await page.locator(".col-side").evaluate(el => getComputedStyle(el).paddingTop), "52px");
    assert.equal(await page.locator(".col-side").evaluate(el => getComputedStyle(el).borderRightWidth), "0px");
    assert.equal(await page.locator(".col-dock").evaluate(el => getComputedStyle(el).borderLeftWidth), "0px");
    assert.deepEqual(await page.locator(".workspace-pane:visible").first().evaluate(el => {
      const css = getComputedStyle(el);
      return [css.borderRadius, css.overflow, css.boxShadow !== "none"];
    }), ["12px", "hidden", true]);
    assert.deepEqual(await page.locator(".col-main").evaluate(el => {
      const css = getComputedStyle(el);
      return [css.backgroundColor, css.boxShadow];
    }), ["rgba(0, 0, 0, 0)", "none"]);
    assert.equal(await page.locator(".shell-status").evaluate(el => getComputedStyle(el).height), "32px");
    assert.equal(await page.locator(".shell-status").evaluate(el => getComputedStyle(el).borderTopWidth), "0px");
    assert.equal(await titlebar.evaluate(el => getComputedStyle(el).getPropertyValue("--wails-draggable").trim()), "drag");
    assert.ok(await titlebar.locator("button").evaluateAll(items => items.every(el => getComputedStyle(el).getPropertyValue("--wails-draggable").trim() === "no-drag")));
    assert.equal(await tabs.evaluate(el => {
      const { x, width } = el.getBoundingClientRect();
      return getComputedStyle(document.elementFromPoint(x + width / 2, 4)).getPropertyValue("--wails-draggable").trim();
    }), "drag");
    assert.equal(await tabs.evaluate(el => getComputedStyle(el).getPropertyValue("--wails-draggable").trim()), "drag");
    assert.equal(await page.locator(".col-side").evaluate(el => getComputedStyle(el).getPropertyValue("--wails-draggable").trim()), "no-drag");
    assert.equal(await titlebar.getByRole("button", {name: "Search", exact: true}).count(), 1);
    await nav.getByRole("button", { name: "Search", exact: true }).click();
    await page.getByRole("dialog", {name:"Jump to..."}).waitFor();
    await page.keyboard.press("Escape");
    assert.equal(await nav.getByRole("button", { name: "Automations" }).count(), 0);
    await nav.getByRole("button", { name: "Activity inbox", exact: true }).click();
    await page.locator(".inbox-screen .section-header", { hasText: "Activity inbox" }).waitFor();
    await side.locator(".ws-projects-heading").waitFor();
    await nav.getByRole("button", { name: "Activity inbox", exact: true }).click();
    await tabs.waitFor();
    await nav.locator('[data-task-source="jira"]').click();
    await page.getByRole("heading", { name: "Jira", exact: true }).waitFor();
    await page.locator(".section-header").getByRole("button", { name: "Go back", exact: true }).click();
    await side.getByRole("button", { name: "Filter workspace visibility" }).click();
    await page.getByRole("menuitemcheckbox", { name: "Workspace details" }).click();
    const primary = side.locator('[data-card="atlas-main"]');
    await primary.getByRole("img", { name: "main folder" }).waitFor();
    await primary.hover();
    const folder = page.locator(".ws-preview > dl > dd").first();
    await folder.waitFor();
    assert.ok((await folder.textContent()).endsWith("/Atlas"));
    assert.ok(!(await primary.innerText()).includes(await folder.textContent()));
    assert.ok(await folder.evaluate(el => el.scrollWidth <= el.clientWidth && el.clientHeight > parseFloat(getComputedStyle(el).lineHeight)));
    await side.locator('[data-card=pagination]').hover();
    await page.getByRole("tooltip").getByText("ATL-42", { exact: true }).waitFor();
    assert.equal(await page.getByRole("tooltip").getByText("1 file · +1 −1", { exact: true }).count(), 0);
    await page.getByRole("tooltip").getByText("main · ↑0 ↓0", { exact: true }).waitFor();
    await nav.locator('[data-task-source="jira"]').click();
    await page.waitForURL(/screen=tasks/);
    await page.getByRole("button", {name:"Go back"}).click();
    await page.waitForURL(/screen=workspaces/);
    await page.getByRole("button", {name:"Go forward"}).click();
    await page.waitForURL(/screen=tasks/);
    await side.getByRole("button", { name: "Settings", exact: true }).click();
    await page.waitForURL(/screen=settings/);
    await page.locator(".settings-layout").waitFor();
    await page.getByRole("dialog", { name:"Settings" }).waitFor();
    assert.ok(await page.locator(".col-side").isVisible());
    await titlebar.waitFor();
    await page.getByRole("button", { name: "Close settings" }).click();
    await page.locator(".section-header").getByRole("button", { name: "Go back" }).waitFor();
    await page.locator(".section-header").getByRole("button", { name: "Go forward" }).waitFor();
    await side.locator(".ws-chat", { hasText: "Paginate search results" }).click();
    const chatActions = page.getByRole("toolbar", { name: "Chat actions" });
    await chatActions.getByRole("button", { name: "Chat settings" }).click();
    await page.getByRole("menuitemradio", { name: "Wide" }).click();
    await page.locator('[data-chat-width="wide"]').waitFor();
    await page.reload();
    await page.locator('[data-chat-width="wide"]').waitFor();
    await chatActions.getByRole("button", { name: "Chat settings" }).click();
    await page.getByRole("menuitemradio", { name: "Comfortable" }).click();
    await page.getByRole("button", { name: "Pane actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Split right", exact: true }).click();
    await page.getByRole("button", { name: "Close split pane" }).click();
    await chatActions.waitFor();
    for (const [width, height] of [[1440,900], [1180,800]]) {
      await page.setViewportSize({ width, height });
      for (const theme of ["dark", "light"]) {
        await page.request.post(preview.url + "/api/settings/set", { data: { patch: { themeMode: theme } } });
        await page.reload();
        await page.locator("[data-native-chat-prompt-editor]:not([data-parked] *, .chat-layer[inert] *):visible").waitFor();
        await side.locator(".ws-chat", { hasText: "Paginate search results" }).waitFor();
        await page.locator(".workspace-tab-bar").first().waitFor();
        if (!await dock.isVisible()) await page.keyboard.press("Meta+Alt+b");
        await dock.waitFor();
        const frameBar = page.locator(".rs-bar[data-top]:visible").first();
        await frameBar.waitFor();
        assert.equal((await frameBar.boundingBox()).height, 52);
        assert.equal(await frameBar.evaluate(el => getComputedStyle(el).paddingTop), "8px");
        assert.equal(await frameBar.evaluate(el => getComputedStyle(el).borderBottomWidth), "0px");
        assert.equal(await frameBar.evaluate(el => getComputedStyle(el).getPropertyValue("--wails-draggable").trim()), "drag");
        assert.ok(await frameBar.locator("button").evaluateAll(items => items.every(el => getComputedStyle(el).getPropertyValue("--wails-draggable").trim() === "no-drag")));
        await page.waitForFunction(dark => document.documentElement.classList.contains("dark") === dark, theme === "dark");
        const mainBounds = await page.locator(".col-main").boundingBox();
        const sideBounds = await page.locator(".col-side").boundingBox();
        const dockBounds = await dock.boundingBox();
        assert.ok(mainBounds.width >= 420);
        assert.equal(mainBounds.x, sideBounds.x + sideBounds.width);
        assert.equal(mainBounds.x + mainBounds.width, dockBounds.x);
        const backgrounds = await page.locator(".hk-window, .cols, .col-side, .col-dock, .right-sidebar, .shell-status")
          .evaluateAll(items => items.map(el => getComputedStyle(el).backgroundColor));
        assert.equal(backgrounds.length, 6);
        assert.equal(new Set(backgrounds).size, 1);
        assert.notEqual(backgrounds[0], await page.locator(".workspace-pane:visible").first().evaluate(el => getComputedStyle(el).backgroundColor));
        if (process.env.REVIEW_SCREENSHOTS) {
          await fs.mkdir(process.env.REVIEW_SCREENSHOTS, { recursive: true });
          await page.screenshot({ animations: "disabled", path: path.join(process.env.REVIEW_SCREENSHOTS, theme + "-" + width + "x" + height + ".png")});
        }
      }
    }
    await page.locator(".shell-titlebar button:has(.lucide-panel-left)").click();
    await page.locator(".ws-catalog").waitFor({ state: "detached" });
    assert.equal(await page.locator(".shell-titlebar").evaluate(el => getComputedStyle(el).paddingLeft), "8px");
    assert.equal((await page.locator(".workspace-titlebar").boundingBox()).width, 54);
    assert.equal((await page.locator(".workspace-titlebar").boundingBox()).height, 52);
    await page.locator(".shell-titlebar button:has(.lucide-panel-left)").click();
    await page.locator(".ws-catalog").waitFor();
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
    assert.equal(await nativeTitlebar.locator("img").count(), 0);
    await page.mouse.move(600, 300);
    const historyGeometry = () => nativeTitlebar.evaluate((bar) => {
      const { top, right } = bar.getBoundingClientRect();
      const history = document.querySelector(".workspace-tab-bar[data-lead] .shell-history");
      const arrow = history.querySelector('[aria-label="Go forward"]').getBoundingClientRect();
      const filter = document.querySelector(".ws-projects-heading .ws-filter").getBoundingClientRect();
      const toggle = bar.querySelector('[aria-label="Toggle sidebar"]').getBoundingClientRect();
      if (bar.querySelectorAll(".brand-mark").length !== 1) throw Error("Expected one space mark");
      if (bar.querySelector(".shell-history") || toggle.left < 80 || toggle.right > history.getBoundingClientRect().left || arrow.bottom >= filter.top)
          throw Error("Title bar controls overlap");
      return { top, center: arrow.top + arrow.height / 2, gutter: history.getBoundingClientRect().left - right };
    });
    assert.deepEqual(await historyGeometry(), { top: 0, center: 30, gutter: 8 });
    const narrowHandle = await page.locator(".col-side .resizer").boundingBox();
    await page.mouse.move(narrowHandle.x + narrowHandle.width / 2, narrowHandle.y + 100);
    await page.mouse.down();
    await page.mouse.move(100, narrowHandle.y + 100);
    await page.mouse.up();
    const narrowBar = await nativeTitlebar.boundingBox();
    const sidebarBorder = await page.locator(".col-side").evaluate(el => parseFloat(getComputedStyle(el).borderRightWidth));
    assert.equal(sidebarBorder, 0);
    assert.equal(narrowBar.width, 220);
    assert.equal((await tabs.boundingBox()).x, narrowBar.x + narrowBar.width);
    if (process.env.REVIEW_SCREENSHOTS) {
      await page.screenshot({
        animations: "disabled",
        clip: { x: narrowBar.x, y: narrowBar.y, width: narrowBar.width + 120, height: 60 },
        path: path.join(process.env.REVIEW_SCREENSHOTS, "sidebar-narrow.png"),
      });
    }
    assert.deepEqual(await historyGeometry(), { top: 0, center: 30, gutter: 8 });
    const handleX = narrowBar.width - narrowHandle.width / 2;
    await page.mouse.move(handleX, 100);
    await page.mouse.down();
    await page.mouse.move(handleX + 90, 100);
    await page.mouse.up();
    assert.equal((await nativeTitlebar.boundingBox()).width, narrowBar.width + 90);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    for (const expanded of [false, true, false]) {
      const expectedWidth = expanded ? narrowBar.width + 90 : 124;
      const frames = await nativeTitlebar.evaluate(async (bar) => {
        const toggle = bar.querySelector('[aria-label="Toggle sidebar"]');
        const strip = document.querySelector(".workspace-tab-strip");
        const tabBar = strip.closest(".workspace-tab-bar");
        const column = bar.closest(".col-side");
        toggle.click();
        const samples = [];
        const started = performance.now();
        do {
          await new Promise(resolve => requestAnimationFrame(resolve));
          const bounds = bar.getBoundingClientRect();
          const side = column.getBoundingClientRect();
          const home = tabBar.querySelector(".workspace-home").getBoundingClientRect();
          const history = tabBar.querySelector(".shell-history").getBoundingClientRect();
          samples.push({
            anchored: bar.isConnected && side.left === 0 && Math.abs(toggle.getBoundingClientRect().left - (side.width ? bounds.right - 36 : 80)) < 1.5,
            width: Math.round(bounds.width),
            fits: history.left >= bounds.right && home.left >= history.right && tabBar.getBoundingClientRect().left === side.right + (side.width ? 0 : 8),
            history: !bar.querySelector(".shell-history") && history.width > 0,
          });
        } while (performance.now() - started < 250);
        return samples;
      });
      assert.ok(frames.every(frame => frame.anchored && frame.width === expectedWidth && frame.fits && frame.history), JSON.stringify(frames));
      assert.equal(await nativeTitlebar.getByRole("button", { name: "Toggle sidebar" }).getAttribute("aria-expanded"), String(expanded));
    }
    await catalog.waitFor({state: "hidden"});
    await waitForInset("80px");
    const attention = await nativeTitlebar.locator(".shell-attention").boundingBox();
    const toggleBounds = await nativeTitlebar.locator("button").boundingBox();
    assert.ok(attention.x >= toggleBounds.x && attention.x + attention.width <= toggleBounds.x + toggleBounds.width);
    assert.ok(toggleBounds.x + toggleBounds.width <= (await tabs.locator(".workspace-home").boundingBox()).x);
    const projectIcon = page.locator(".workspace-path .ws-project-badge");
    const iconBounds = await projectIcon.boundingBox();
    assert.equal(iconBounds.width, 17);
    assert.equal(iconBounds.height, 17);
    await projectIcon.hover();
    await page.getByRole("tooltip", { name: "Switch project", exact: true }).waitFor();
    await page.mouse.move(600, 300);
    if (process.env.REVIEW_SCREENSHOTS) {
      await page.screenshot({ animations: "disabled", path: path.join(process.env.REVIEW_SCREENSHOTS, "sidebar-collapsed.png") });
    }
    await page.evaluate(() => { document.documentElement.dataset.fullscreen = "true"; });
    await waitForInset("8px");
    assert.equal((await nativeTitlebar.boundingBox()).width, 54);
    await page.evaluate(() => { document.documentElement.dataset.fullscreen = "false"; });
    await waitForInset("80px");
    await nativeTitlebar.getByRole("button", { name: "Toggle sidebar" }).click();
    await catalog.waitFor();

    const settingsSearch = page.locator(".set-nav input");
    for (const width of [1440, 980]) {
      await page.setViewportSize({ width, height: 800 });
      for (const expanded of [false, true]) {
        const toggle = nativeTitlebar.getByRole("button", { name: "Toggle sidebar" });
        if (await toggle.getAttribute("aria-expanded") !== String(expanded)) await toggle.click();
        await page.waitForFunction(open => document.querySelector(".workspace-titlebar").dataset.floating === String(!open), expanded);
        await page.goto(preview.url + "/#screen=settings&sec=general");
        await settingsSearch.waitFor();
        const bar = await nativeTitlebar.boundingBox();
        const field = await settingsSearch.boundingBox();
        assert.ok(field.x >= bar.x + bar.width || field.y >= bar.y + bar.height, JSON.stringify({ width, expanded, bar, field }));
        await settingsSearch.click();
        await settingsSearch.fill("workspace");
        await page.locator(".set-nav [role=option]").first().waitFor();
        await settingsSearch.press("Escape");
        if (!expanded && width === 980) {
          for (const theme of ["dark", "light"]) {
            const saved = await page.request.post(preview.url + "/api/settings/set", { data: { patch: { themeMode: theme } } });
            assert.ok(saved.ok());
            await page.reload();
            await settingsSearch.waitFor();
            await page.waitForFunction(dark => document.documentElement.classList.contains("dark") === dark, theme === "dark");
            const background = el => getComputedStyle(el).backgroundColor;
            const sidebarColor = await page.locator(".set-nav").evaluate(background);
            assert.notEqual(sidebarColor, "rgba(0, 0, 0, 0)");
            assert.equal(await page.locator(".settings-dialog").evaluate(background), sidebarColor);
            assert.notEqual(await page.locator(".settings-sheet").evaluate(background), sidebarColor);
            assert.ok((await page.locator(".set-nav").boundingBox()).y >= 36);
            assert.equal(await page.locator(".settings-dialog").count(), 1);
            if (process.env.REVIEW_SCREENSHOTS) {
              await page.screenshot({ animations: "disabled", path: path.join(process.env.REVIEW_SCREENSHOTS, `settings-collapsed-${theme}.png`) });
            }
          }
        }
        await page.getByRole("button", {name:"Close settings"}).click();
        await settingsSearch.waitFor({state:"detached"});
      }
    }
    assert.deepEqual(errors, []);
    console.log("Shell smoke passed");
  } finally {
    await browser?.close();
    await preview.close();
  }
}
smoke().catch(error => { console.error(error); process.exitCode = 1; });
