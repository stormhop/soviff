const assert = require("node:assert/strict");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-limits-", process.env, { fixture: "orca-parity" });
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
    await page.route("**/api/usage/read", (route) => {
      const id = route.request().postDataJSON().provider;
      return route.fulfill({ json: { windows: [{
        usedPercent: { codex: 8, claude: 74, antigravity: 98 }[id],
        windowDurationMins: id === "codex" ? 10080 : 300,
        group: id === "antigravity" ? "Gemini" : "",
        resetsAt: Math.floor(Date.now() / 1000) + 3600,
      }] } });
    });
    const settings = preview.url + "/#screen=settings&sec=appearance&target=status-bar";
    const bar = page.locator(".settings-dialog #status-bar");
    const header = page.locator("button.workspace-usage");
    const sample = bar.locator(".settings-sample");
    const choose = (name) => bar.locator("#header-providers").getByRole("button", { name, exact: true });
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
    await page.locator("[data-workspace-layout]:visible").first().waitFor();
    await header.hover();
    const hint = page.getByRole("tooltip").filter({ hasText: /Antigravity.*Gemini.*98%/ });
    await hint.waitFor();
    assert.match(await hint.textContent(), /Claude.*74%/);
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
    await sample.locator(".workspace-quota-period").first().waitFor();
    await page.reload();
    await sample.waitFor();
    await page.goto(workspace);
    await header.locator('[data-quota="antigravity"]').waitFor();
    assert.deepEqual(await quotas(header), ["antigravity", "claude", "codex"]);
    await header.getByText("2%", { exact: true }).waitFor();
    await header.getByText("Gemini", { exact: true }).waitFor();
    const refresh = page.locator(".workspace-limits").getByRole("button", { name: "Refresh rate limits" });
    const refreshed = page.waitForResponse(response => response.url().endsWith("/api/usage/read") &&
      response.request().postDataJSON().action === "refresh" && response.ok());
    await refresh.click();
    await refreshed;
    assert.equal(await header.getAttribute("aria-expanded"), "false");
    await header.click();
    await page.locator("#workspace-resources section").nth(2).waitFor();
    await page.keyboard.press("Escape");
    const nav = page.locator(".ws-nav");
    const shell = page.locator(".shell-header");
    const actions = shell.getByRole("button", { name: "Workspace actions" });
    const toggle = shell.getByRole("button", { name: "Toggle right sidebar" });
    const dock = page.locator(".right-sidebar");
    const titlebar = await shell.elementHandle();
    const geometry = () => shell.locator(".workspace-project, .workspace-branch, .workspace-usage, .dock-toggle").evaluateAll((buttons) =>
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
      assert.equal(bounds.length, 4);
      assert.equal((await shell.boundingBox()).height, 44);
      const projects = await page.locator(".ws-projects-heading").boundingBox();
      assert.equal(projects.y, 44);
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
        assert.equal(box.y, 44, name);
        assert.equal(box.height, 36, name);
        assert.equal(await titlebar.evaluate((el) => el.isConnected), true);
        assert.equal(await shell.locator(".workspace-path").count(), 0, name);
        assert.equal(await actions.count(), 0, name);
        assert.equal(await shell.locator(".dock-toggle").count(), 0, name);
        const controls = await geometry();
        assert.equal(controls.length, 1, name);
        assert.deepEqual(controls[0].slice(1), bounds[2].slice(1), name);
        assert.deepEqual(await quotas(header), ["antigravity", "claude", "codex"]);
        assert.equal(await page.locator(".workspace-usage-refresh").count(), 1);
        await header.click();
        await page.locator("#workspace-resources").getByRole("button", { name: "Refresh rate limits" }).waitFor();
        await page.keyboard.press("Escape");
        await page.locator("#workspace-resources").waitFor({ state: "hidden" });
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
    assert.deepEqual(await quotas(header), ["antigravity"]);
    await page.setViewportSize({ width: 1440, height: 1280 });
    await page.goto(settings);
    await save(choose("Reset Header providers"));
    await save(bar.getByRole("radio", { name: "Compact" }));
    await save(bar.getByRole("radio", { name: "% used" }));
    assert.equal(await sample.locator(".workspace-quota-period").count(), 0);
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
    assert.deepEqual(errors, []);
    console.log("Header usage smoke passed");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch((error) => { console.error(error); process.exitCode = 1; });
