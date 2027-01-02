const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke() {
  const preview = await startTempPreview("tovvu-platform-", process.env, { fixture: "demo" });
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const demo = (await fs.readdir(preview.state)).find((name) => name.startsWith("demo-"));
    const repo = await fs.realpath(path.join(preview.state, demo, "pagination"));
    const pages = [
      ["welcome", "#/welcome?ws=pagination", ".home-context"],
      ["chat", "#screen=workspaces&ws=pagination&tab=chat%3Asearch", "[data-native-chat-root]"],
      ["editor", "#screen=workspaces&ws=pagination&tab=file", ".monaco-editor"],
      ["review", "#/review?repo=" + encodeURIComponent(repo) + "&mode=working&path=index.ts", ".monaco-editor"],
      ["tasks", "#screen=tasks", ".tasks-page"],
      ["popout", "?popout=tasks#screen=tasks", ".tasks-page"],
    ];
    for (const section of [
      "general", "appearance", "notifications", "shortcuts", "agents", "chat-ui",
      "orchestration", "skills", "mcp-servers", "input", "terminal", "git", "workspace-cleanup",
      "integrations", "developer-permissions", "maintenance", "accounts", "quick-commands",
      "onboarding", "stats", "teams", "repo-atlas",
    ]) {
      pages.push(["settings-" + section, "#screen=settings&sec=" + section, "[role=dialog] h1"]);
    }
    const shots = process.env.REVIEW_SCREENSHOTS;
    if (shots) await fs.mkdir(shots, { recursive: true });
    for (const [lang, colorScheme, width, height] of [["en","light",1366,768],["ru","dark",940,620]]) {
      const ctx = await browser.newContext({
        userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/145.0.0.0 Safari/537.36",
        locale: lang, colorScheme, viewport: { width, height },
      });
      const response = await ctx.request.post(preview.url + "/api/settings/set", {
        data: { patch: { uiLanguage: lang, themeMode: colorScheme, checkAgentCliUpdates: false } },
      });
      assert.equal(response.status(), 200);
      await ctx.addInitScript(() => Object.defineProperty(navigator, "platform", { get: () => "Win32" }));
      await ctx.route("**/api/app/info", (route) => route.fulfill({ json: { os: "windows", arch: "amd64", version: "dev", packaged: false, customFrame: true } }));
      for (const [name, route, selector] of pages) {
        const page = await ctx.newPage();
        const errors = [];
        const failed = [];
        page.on("pageerror", (e) => errors.push(e.message));
        page.on("response", (r) => { if (r.status() >= 400) { errors.push([new URL(r.url()).pathname, r.status()]); failed.push(r.text().catch(() => "")); } });
        await page.goto(preview.url + "/" + route);
        await page.locator(selector).first().waitFor({ timeout: 10000 }).catch(async (error) => {
          const text = await page.locator("body").innerText();
          throw new Error([lang + " " + name + " did not open at " + page.url(), JSON.stringify(errors), text.slice(0, 1500)].join("\n"), { cause: error });
        });
        await page.waitForFunction((lang) => document.documentElement.lang === lang, lang);
        await page.evaluate(() => document.fonts.ready);
        assert.equal(await page.locator("html").getAttribute("data-os"), "win");
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, name);
        if (name !== "popout") {
          await page.locator(".windows-caption [data-caption=maximize]").waitFor();
          assert.equal(await page.locator(".windows-caption button").count(), 3);
          const caption = await page.locator(".windows-caption").boundingBox();
          assert.deepEqual(caption, { x: width - 138, y: 0, width: 138, height: 40 });
          const collisions = await page.locator(".cols button:visible, .cols [role=combobox]:visible").evaluateAll((buttons, x) =>
            buttons.filter(button => {
              const box = button.getBoundingClientRect();
              if (box.top >= 40 || box.bottom <= 0 || box.right <= x) return false;
              const clip = button.closest(".workspace-tab-strip, .rail-page, .workspace-pane");
              return !clip || clip.getBoundingClientRect().right > x;
            }).map(el => el.outerHTML.slice(0, 120)), caption.x);
          assert.deepEqual(collisions, [], name);
          if (name === "chat") {
            const [brand, toggle] = await Promise.all([".brand-mark img", '[aria-expanded] .lucide-panel-left'].map((item) => page.locator(".shell-titlebar " + item).first().boundingBox()));
            assert.ok(brand.x + brand.width <= toggle.x);
            const tabs = page.locator(".workspace-tab-bar[data-top]").first();
            assert.equal((await tabs.boundingBox()).height, 40);
            assert.equal(await tabs.evaluate(el => getComputedStyle(el).backgroundColor), "rgba(0, 0, 0, 0)");
            const body = page.locator(".workspace-pane-body").first();
            assert.equal((await body.boundingBox()).y, 40);
            assert.equal(await body.evaluate(el => getComputedStyle(el).borderRadius), "12px");
            const maximize = page.locator('[data-caption="maximize"]');
            assert.equal(await maximize.evaluate(el => getComputedStyle(el).getPropertyValue("--wails-non-client-region").trim()), "maximize");
            await page.evaluate(() => { document.documentElement.dataset.maximized = "true"; });
            assert.equal(await maximize.locator(".caption-restore").isVisible(), true);
            assert.equal((await maximize.locator("svg:visible").boundingBox()).width, 10);
            await page.evaluate(() => { document.documentElement.dataset.maximized = "false"; });
            assert.equal(await maximize.locator(".caption-restore").isVisible(), false);
            const dock = await page.locator(".rs-bar[data-top]").count();
            if (dock) {
              const last = await page.locator(".rs-bar[data-top] .dock-toggle").boundingBox();
              assert.ok(last.x + last.width <= caption.x);
              assert.equal(await page.locator(".rs-bar[data-top]").evaluate((el) => el.scrollWidth > el.clientWidth), false);
            }
          }
        }
        if (name.startsWith("settings-")) {
          const content = await page.locator("[role=dialog]").first().innerText();
          assert.doesNotMatch(content, /macOS Permissions|Разрешения macOS|On this Mac|⌘/);
          if (name === "settings-shortcuts") assert.match(content, /Ctrl/);
          if (name === "settings-developer-permissions") assert.match(content, /General|Общие/);
        }
        if (shots) await page.screenshot({path: path.join(shots, lang + "-" + name + ".png"), animations: "disabled"});
        assert.deepEqual(errors, [], lang + " " + name + " " + JSON.stringify(errors) + " " + (await Promise.all(failed)).join(" | "));
        await page.close();
      }
      const system = await ctx.newPage();
      await system.route("**/api/app/info", (route) => route.fulfill({ json: { os: "windows", arch: "amd64", version: "dev", packaged: false, customFrame: false } }));
      await system.goto(preview.url + "/#screen=workspaces&ws=pagination&tab=chat%3Asearch");
      await system.locator('.hk-window[data-frame="system"] .workspace-tab-bar[data-top]').first().waitFor();
      assert.equal(await system.locator(".windows-caption").count(), 0);
      assert.equal(await system.locator(".hk-window").evaluate(el => getComputedStyle(el).getPropertyValue("--reserve-r").trim()), "0px");
      if (shots) await system.screenshot({path: path.join(shots, lang + "-system.png"), animations: "disabled"});
      await system.close();
      console.log(lang, colorScheme, pages.length, "Windows UI states and system frame passed");
      await ctx.close();
    }
  } finally {
    await browser?.close();
    await preview.close();
  }
}
smoke().catch((error) => { console.error(error); process.exitCode = 1; });
