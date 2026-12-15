const assert = require("node:assert/strict");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-limits-", process.env, { fixture: "demo" });
  let browser;
  try {
    browser = await (process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium).launch();
    const page = await browser.newPage({ locale: "en-US", reducedMotion: "reduce", viewport: { width: 1440, height: 1280 } });
    page.setDefaultTimeout(7500);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/api/agent/providers", async (route) => {
      const providers = await (await route.fetch()).json();
      const antigravity = providers.find((p) => p.id === "antigravity");
      if (antigravity) antigravity.ready = true;
      else providers.push({ id: "antigravity", kind: "acp", name: "Antigravity", ready: true });
      await route.fulfill({ json: providers });
    });
    const usage = { codex: 8, claude: 74, antigravity: 98 };
    const polls = [];
    await page.route("**/api/usage/read", (route) => {
      const { provider: id, action } = route.request().postDataJSON();
      if (action === "poll") polls.push(id);
      return route.fulfill({ json: { windows: [{
        usedPercent: usage[id],
        windowDurationMins: id === "codex" ? 10080 : 300,
        group: id === "antigravity" ? "Gemini" : "",
        resetsAt: Math.floor(Date.now() / 1000) + 86400,
      }] } });
    });
    const settings = preview.url + "/#screen=settings&sec=appearance&target=status-bar";
    const bar = page.locator(".settings-dialog #status-bar");
    const header = page.locator(".shell-status-limits button.usage-roster-trigger");
    const sample = bar.locator(".settings-sample");
    const choose = (name) => bar.locator("#status-bar-providers").getByRole("button", { name, exact: true });
    const save = async (control) => {
      const [response] = await Promise.all([
        page.waitForResponse((r) => r.url().endsWith("/api/settings/set") && r.ok()),
        control.click(),
      ]);
      return response.json();
    };
    const quotas = (scope) => scope.locator("[data-quota]:visible").evaluateAll((els) => els.map((el) => el.dataset.quota));
    await page.request.post(preview.url + "/api/settings/set", { data: { patch: { agentDashboard: true } } });
    await page.goto(preview.url);
    await header.locator('[data-quota="antigravity"]').waitFor();
    await page.getByLabel("Status bar", { exact: true }).waitFor();
    await page.locator("[data-workspace-layout]:visible").first().waitFor();
    assert.deepEqual(await quotas(header), ["codex", "claude", "antigravity"]);
    assert.equal(await page.locator(".shell-header [data-quota], .shell-header .workspace-limits").count(), 0);
    assert.equal(await page.locator(".resource-details-toggle").count(), 0);
    assert.equal(await header.locator(".quota-bar-meter").count(), 3);
    const footerBounds = await page.locator(".shell-status").boundingBox();
    assert.ok((await header.boundingBox()).x < 20);
    assert.ok((await header.boundingBox()).y >= footerBounds.y);
    const workspace = page.url();
    await page.goto(settings);
    await sample.waitFor();
    assert.deepEqual(await quotas(sample), ["codex", "claude", "antigravity"]);
    await save(choose("Antigravity"));
    assert.deepEqual(await quotas(sample), ["antigravity"]);
    assert.deepEqual((await save(choose("Claude"))).headerProviders, ["antigravity", "claude"]);
    assert.equal(await choose("Codex").isDisabled(), false);
    assert.deepEqual((await save(choose("Codex"))).headerProviders, ["antigravity", "claude", "codex"]);
    await save(bar.getByRole("radio", { name: "Detailed" }));
    await save(bar.getByRole("radio", { name: "% remaining" }));
    await sample.locator("[data-quota-group]").first().waitFor();
    await page.reload();
    await sample.waitFor();
    await page.goto(workspace);
    await header.locator('[data-quota="antigravity"]').waitFor();
    assert.deepEqual(await quotas(header), ["antigravity", "claude", "codex"]);
    await header.locator('[data-provider="antigravity"]').filter({ hasText: "2%" }).waitFor();
    await header.getByText("Gemini", { exact: true }).waitFor();
    await header.click();
    const usageMenu = page.getByRole("menu", { name: "Usage", exact: true });
    await usageMenu.waitFor();
    assert.ok((await usageMenu.boundingBox()).y < (await header.boundingBox()).y);
    await usageMenu.getByRole("menuitem", { name: "Antigravity usage", exact: true }).press("ArrowRight");
    const antigravityDetails = page.getByRole("menu", { name: "Antigravity usage", exact: true });
    await antigravityDetails.getByRole("meter", { name: "Gemini · 5h" }).waitFor();
    assert.equal(await antigravityDetails.getByRole("button", { name: /Pin .* in the status bar/ }).count(), 0);
    await page.keyboard.press("ArrowLeft");
    await antigravityDetails.waitFor({ state: "hidden" });
    const refresh = usageMenu.getByRole("menuitem", { name: "Refresh rate limits" });
    const refreshed = page.waitForResponse(response => response.url().endsWith("/api/usage/read") &&
      response.request().postDataJSON().action === "refresh" && response.ok());
    await refresh.click();
    await refreshed;
    await page.keyboard.press("Escape");
    const nav = page.locator(".ws-nav");
    const shell = page.locator(".shell-header");
    const actions = shell.getByRole("button", { name: "Workspace actions" });
    const toggle = shell.getByRole("button", { name: "Toggle right sidebar" });
    const dock = page.locator(".right-sidebar");
    const titlebar = await page.locator(".shell-titlebar").elementHandle();
    const geometry = () => shell.locator(".workspace-project, .workspace-branch, .dock-toggle").evaluateAll((buttons) =>
      buttons.map((button) => {
        const { x, y, width, height } = button.getBoundingClientRect();
        return [x, y, width, height];
      }),
    );
    for (const width of [1440, 900, 690]) {
      await page.setViewportSize({ width, height: 800 });
      await page.locator(".workspace-project").waitFor();
      await page.evaluate(async () => {
        await document.fonts.ready;
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      });
      const bounds = await geometry();
      const expanded = await toggle.getAttribute("aria-expanded");
      assert.equal(bounds.length, 3);
      assert.equal((await shell.boundingBox()).height, 44);
      const projects = await page.locator(".ws-projects-heading").boundingBox();
      const quick = await page.locator(".ws-quick").boundingBox();
      assert.equal(quick.y, 44);
      assert.equal(projects.y, quick.y + quick.height);
      assert.equal(projects.height, 36);
      for (const [name, selector] of [
        ["Agents", ".agents-page"],
        ["Tasks", ".tasks-page"],
        ["Activity", ".activity-page"],
        ["Agent dashboard", ".agent-dashboard"],
        ["Workspace board", ".workspace-board"],
      ]) {
        await nav.getByRole("button", { name, exact: true }).click();
        const section = page.locator(selector + " .section-header");
        await section.waitFor();
        const box = await section.boundingBox();
        assert.equal(box.y, 0, name);
        assert.equal(box.height, 44, name);
        assert.equal(await shell.count(), 0, name);
        assert.equal(await section.evaluate(el => getComputedStyle(el).getPropertyValue("--wails-draggable").trim()), "drag");
        assert.ok(await section.locator("button").evaluateAll(items =>
          items.every(el => getComputedStyle(el).getPropertyValue("--wails-draggable").trim() === "no-drag")
        ));
        assert.equal(await titlebar.evaluate((el) => el.isConnected), true);
        assert.equal(await shell.locator(".workspace-path").count(), 0, name);
        assert.equal(await actions.count(), 0, name);
        assert.equal(await shell.locator(".dock-toggle").count(), 0, name);
        const controls = await geometry();
        assert.equal(controls.length, 0, name);
        assert.equal(await shell.locator("[data-quota]").count(), 0);
        const status = await page.getByLabel("Status bar", { exact: true }).boundingBox();
        assert.equal(status.y + status.height, page.viewportSize().height);
        assert.deepEqual(await quotas(header), ["antigravity", "claude", "codex"]);
        assert.equal(await page.locator(".resource-details-toggle").count(), 0);
        assert.equal(await page.locator(".shell-status-limits").getByRole("button", { name: "Refresh usage" }).count(), 1);
        await header.click();
        await page.getByRole("menu", { name: "Usage", exact: true }).getByRole("menuitem", { name: "Refresh rate limits" }).waitFor();
        await page.keyboard.press("Escape");
      }
      await nav.getByRole("button", { name: "Projects", exact: true }).click();
      await page.locator(".workspace-tab-bar").first().waitFor();
      await actions.waitFor();
      assert.equal(await toggle.getAttribute("aria-expanded"), expanded);
      assert.deepEqual(await geometry(), bounds);
    }
    await dock.waitFor({ state: "hidden" });
    for (const [name, selector, shortcut] of [
      ["Agents", ".agents-page", "Control+Shift+d"],
      ["Workspace board", ".workspace-board", "Control+Alt+b"],
    ]) {
      await nav.getByRole("button", { name, exact: true }).click();
      await page.locator(selector).waitFor();
      assert.equal(await shell.locator(".dock-toggle").count(), 0, name);
      assert.equal(await actions.count(), 0, name);
      await page.keyboard.press(shortcut);
      await nav.getByRole("button", { name: "Projects", exact: true }).click();
      await toggle.waitFor();
      assert.equal(await toggle.getAttribute("aria-expanded"), "false", name);
    }
    await toggle.click();
    await dock.waitFor();
    await toggle.click();
    await dock.waitFor({ state: "hidden" });
    await page.setViewportSize({ width: 560, height: 800 });
    assert.ok((await quotas(header)).length > 0);
    await page.setViewportSize({ width: 1440, height: 1280 });
    await page.goto(settings);
    await save(choose("Reset Status bar providers"));
    await save(bar.getByRole("radio", { name: "Compact" }));
    await save(bar.getByRole("radio", { name: "% used" }));
    assert.equal(await sample.locator("[data-quota-group]").count(), 0);
    const names = {
      codex: "Codex usage", claude: "Claude usage", antigravity: "Antigravity usage",
      activity: "Agent activity", ports: "Ports", resources: "Resource Manager",
      awake: "Keep awake", blame: "Git blame", "cli-updates": "CLI updates",
    };
    for (const [id, name] of Object.entries(names)) {
      const row = sample.locator('[data-indicator="' + id + '"], [data-provider="' + id + '"]');
      const toggle = bar.getByRole("switch", { name, exact: true });
      await row.waitFor();
      assert.ok((await save(toggle)).hiddenStatusSegments.includes(id));
      await row.waitFor({ state: "detached" });
      await save(toggle);
      await row.waitFor();
    }
    await page.goto(workspace);
    await page.clock.install();
    const initialPoll = page.waitForResponse(response => {
      if (!response.url().endsWith("/api/usage/read")) return false;
      const { provider, action } = response.request().postDataJSON();
      return provider === "codex" && action === "poll";
    });
    await page.reload();
    await (await initialPoll).finished();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const codex = header.locator('[data-quota="codex"]');
    await codex.getByText("8%", { exact: true }).waitFor();
    await header.locator('[data-quota="antigravity"]').waitFor();
    const visibility = (visible) => page.evaluate((visible) => {
      Object.defineProperty(document, "hidden", { configurable: true, value: !visible });
      Object.defineProperty(document, "visibilityState", { configurable: true, value: visible ? "visible" : "hidden" });
      document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
      window.dispatchEvent(new Event(visible ? "focus" : "blur"));
    }, visible);
    await visibility(false);
    polls.length = 0;
    usage.codex = 47;
    await page.clock.fastForward(310_000);
    await codex.getByText("47%", { exact: true }).waitFor();
    assert.deepEqual(polls, ["codex"]);
    usage.codex = 53;
    await page.clock.setSystemTime(new Date(await page.evaluate(() => Date.now() + 1_800_000)));
    await visibility(true);
    await codex.getByText("53%", { exact: true }).waitFor();
    assert.equal(polls.filter(id => id === "codex").length, 2);
    assert.ok(!polls.includes("claude"));
    assert.deepEqual(errors, []);
    console.log("Status bar quotas and navigation passed");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch((error) => { console.error(error); process.exitCode = 1; });
