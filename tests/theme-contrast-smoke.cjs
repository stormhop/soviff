const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { connectSpaces } = require("./lib/task-navigation.cjs");

function measure(targets) {
  const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const pixel = (layers) => {
    ctx.clearRect(0, 0, 1, 1);
    for (const layer of layers) {
      ctx.fillStyle = layer;
      ctx.fillRect(0, 0, 1, 1);
    }
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    if (a !== 255) throw new Error("Missing backdrop for " + layers.join(", "));
    return [r, g, b];
  };
  const luminance = (rgb) => rgb.reduce((sum, channel, i) => {
    const v = channel / 255;
    return sum + [0.2126, 0.7152, 0.0722][i] * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  }, 0);
  const surface = (node) => {
    const layers = [];
    for (let n = node; n; n = n.parentElement) layers.unshift(getComputedStyle(n).backgroundColor);
    return layers;
  };
  return targets.map(([name, selector, property = "color", min = 4.5, backdrop]) => {
    const el = document.querySelector(selector);
    if (!el || !el.getClientRects().length) throw new Error("Missing " + name + " " + selector);
    const style = getComputedStyle(el);
    const outside = property === "backgroundColor" || property === "boxShadow";
    const layers = surface(backdrop ? document.querySelector(backdrop) : outside ? el.parentElement : el);
    const paint = property === "boxShadow"
      ? style.boxShadow.match(/(?:rgba?|color)\([^)]+\)/)?.[0]
      : property === "placeholder" ? getComputedStyle(el, "::placeholder").color : style[property];
    if (!paint) throw new Error("Missing " + property + " for " + name);
    const bg = pixel(layers);
    const fg = pixel([...layers, paint]);
    const [lo, hi] = [luminance(bg), luminance(fg)].sort((a, b) => a - b);
    return { name, fg, bg, ratio: (hi + 0.05) / (lo + 0.05), min };
  });
}

async function smoke() {
  const source = await fs.readFile("apps/desktop/frontend/src/shared/lib/app-themes.ts", "utf8");
  const themes = [...source.matchAll(/\{ id: "([\w-]+)", scheme: "(light|dark)"/g)];
  assert.ok(themes.length >= 12);
  const preview = await startTempPreview("soviff-contrast-", process.env, { fixture: "jira" });
  const shots = process.env.SMOKE_SHOTS;
  let browser;
  try {
    browser = await (process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium).launch();
    const page = await browser.newPage({ viewport: { width: 1360, height: 800 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(7500);
    const results = {};
    const failures = [];
    const errors = [];
    const brand = new Map();
    page.on("pageerror", e => errors.push(e.message));
    await connectSpaces(preview.url, { Jira: "server:demo", GitLab: "lab" });
    const jira = '.ws-nav-row[data-task-source="jira"]';
    for (const [, id, scheme] of themes) {
      const reading = results[id] = [];
      const collect = async (...targets) => {
        reading.push(...await page.evaluate(measure, targets));
      };
      const shot = async (label, element = page) => {
        if (shots) await element.screenshot({ path: path.join(shots, id + "-" + label + ".png"), animations: "disabled" });
      };
      await page.goto("about:blank");
      const response = await page.request.post(preview.url + "/api/settings/set", {
        data: { patch: { uiLanguage: "ru", themeMode: scheme, [scheme + "Theme"]: id, onboarding: { done: true } } },
      });
      assert.ok(response.ok());
      await page.goto(preview.url + "/#screen=workspaces&ws=pagination&tab=chat:search");
      await page.locator('html[data-theme="' + id + '"] ' + jira).waitFor();
      await page.locator("[data-native-chat-user-message]").first().waitFor();
      await page.locator(".ws-chat-row[data-current]").first().waitFor();
      await page.evaluate(() => document.fonts.ready);
      await page.mouse.move(600, 5);
      await page.locator(".ws-nav-row .dock-count").first().waitFor();
      await page.locator("[data-native-chat-prompt-editor]:visible").first().click();
      await page.locator(".native-chat-composer-stack:focus-within").first().waitFor();
      await collect(
        ["Jira", jira + " path", "fill", 3],
        ["Settings", '.ws-nav-row[aria-label="Настройки"] svg', "color", 3],
        ["Dock counter", ".ws-nav-row .dock-count"],
        ["Waiting", ".ws-waiting-label small"],
        ["Composer", ".native-chat-prompt-hint"],
        ["Composer focus", ".native-chat-composer-stack:focus-within", "boxShadow", 3],
        ["Space", ".ws-space-switcher .truncate"],
        ["Project", ".ws-project-title .truncate"],
        ["Chat", ".ws-chat-row[data-current] .ws-chat-title"],
        ["Section", ".ws-list-heading-title"],
        ["Tab", '.workspace-tab[data-active="true"] [role=tab]'],
        ["Message", "[data-native-chat-user-message]"],
      );
      await shot("dock", page.locator(".ws-nav"));
      await shot("chat");
      await page.locator(".ws-space-switcher").click();
      await page.locator(".ws-space-option").first().hover();
      await collect(
        ["Space icon", ".ws-space-option-icon svg", "color", 3],
        ["Space detail", ".ws-space-option-detail"],
      );
      await page.keyboard.press("Escape");
      await page.locator(".ws-space-menu").waitFor({ state: "detached" });
      await page.locator(jira).hover();
      await collect(["Jira hover", jira + " path", "fill", 3]);
      await page.locator(jira).click();
      await page.mouse.move(600, 5);
      const option = page.getByRole("option", { name: "Atlas Kanban", exact: true });
      const card = page.locator(".jira-card[data-issue]").first();
      await option.or(card).first().waitFor();
      if (await option.isVisible()) await option.click();
      await card.waitFor();
      await page.locator(jira + '[aria-current="page"]').waitFor();
      const create = 'button[aria-label="Новая задача Jira"]';
      await page.locator(create).waitFor();
      await collect(
        ["Jira active", jira + " path", "fill", 3],
        ["Board column", ".jira-column-head .truncate"],
        ["Column on board", ".jira-column", "backgroundColor", 1.06],
        ["Card on column", ".jira-card", "backgroundColor", 1.06, ".jira-column"],
        ["Issue title", ".jira-card-title"],
        ["Issue key", ".jira-card .jira-key"],
        ["Issue type", ".jira-card .jira-kind svg", "color", 3],
        ["Filter", ".jira-filter"],
        ["Primary button", create],
      );
      await shot("active", page.locator(".ws-nav"));
      await shot("board");
      await page.locator(create).hover();
      await collect(["Primary button hover", create]);
      await card.hover();
      await collect(["Issue hover", ".jira-card .jira-key"]);
      await card.locator(".jira-key").hover();
      await collect(["Issue link hover", ".jira-card .jira-key"]);
      await page.locator(".ws-nav-row").first().click();
      await page.locator('.inbox-sources [data-inbox-source="Jira"]').waitFor();
      await collect(["Jira inbox", '.inbox-sources [data-inbox-source="Jira"] path', "fill", 3]);
      await collect(["Inbox search", ".inbox-search input", "placeholder"]);
      await shot("inbox");
      await page.locator('.inbox-sources [data-inbox-source="Jira"]').click();
      await collect(["Jira inbox active", '.inbox-sources [data-inbox-source="Jira"][aria-pressed=true] path', "fill", 3]);
      await page.goto(preview.url + "/#screen=settings&sec=general");
      await page.locator(".set-inner [data-slot=switch-thumb]").first().waitFor();
      await collect(
        ["Settings selected", '.settings-nav-item[aria-current="page"]'],
        ["Settings heading", ".set-inner h1"],
        ["Switch thumb", ".set-inner [data-slot=switch-thumb]", "backgroundColor", 3],
        ["Switch track", ".set-inner [data-slot=switch]", "backgroundColor", 3],
        ["Settings label", ".set-inner [role=combobox]"],
      );
      await shot("settings");
      for (const { name, fg, ratio, min } of reading) {
        if (ratio < min) failures.push(id + " " + name + " " + ratio.toFixed(3));
        if (name.startsWith("Jira")) {
          if (!brand.has(scheme)) brand.set(scheme, fg.join(","));
          if (brand.get(scheme) !== fg.join(",") || !(fg[2] > fg[1] && fg[1] > fg[0])) {
            failures.push(id + " " + name + " unexpected brand color: " + fg.join(","));
          }
        }
      }
    }
    if (shots) await fs.writeFile(path.join(shots, "ratios.json"), JSON.stringify(results, null, 2));
    assert.deepEqual(errors, []);
    assert.deepEqual(failures, []);
    console.log(themes.length, "themes passed in the workspace, dock, space menu, Jira board, inbox and settings");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch(error => { console.error(error); process.exitCode = 1; });
