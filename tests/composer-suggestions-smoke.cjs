const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const playwright = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { post } = require("./lib/workspace-smoke.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-suggestions-", process.env, { fixture: "demo" });
  let browser, page;
  const shot = async name => {
    if (!page || !process.env.REVIEW_SCREENSHOTS) return;
    await fs.mkdir(process.env.REVIEW_SCREENSHOTS, { recursive: true });
    await page.screenshot({ animations: "disabled", path: path.join(process.env.REVIEW_SCREENSHOTS, name + ".png") });
  };
  try {
    browser = await playwright[process.env.REVIEW_BROWSER || "chromium"].launch();
    page = await browser.newPage({ viewport: { width: 1250, height: 640 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(7500);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    const demo = (await fs.readdir(preview.state)).find(p => p.startsWith("demo-"));
    const folder = path.join(preview.state, demo, "pagination", "article");
    await fs.mkdir(folder);
    await Promise.all(Array.from({ length: 30 }, (_, j) => fs.writeFile(path.join(folder, "chapter-" + j + ".tex"), "text")));
    await post(preview.url, "settings/set", { patch: { uiLanguage: "ru", themeMode: "dark", onboarding: { done: true } } });
    const input = page.locator("[data-native-chat-prompt-editor][contenteditable=true]:not([data-parked] *, .chat-layer[inert] *):visible");
    const list = page.getByRole("listbox").filter({ has: page.getByRole("option", { name: /chapter-/ }) });
    const check = async (popup, below) => {
      await popup.waitFor();
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const position = await popup.evaluate(el => {
        const pane = el.closest(".chat-start, [data-native-chat-root]").getBoundingClientRect();
        const card = el.closest(".native-chat-composer-stack").getBoundingClientRect();
        const box = el.getBoundingClientRect();
        const active = el.querySelector('[aria-selected="true"]').getBoundingClientRect();
        return {
          fits: box.top >= pane.top && box.bottom <= pane.bottom && box.left >= pane.left && box.right <= pane.right,
          attached: Math.abs(box.left - card.left) < 2 && Math.abs(box.width - card.width) < 2,
          edge: Math.min(Math.abs(box.bottom - card.top), Math.abs(box.top - card.bottom)),
          below: box.top >= card.bottom,
          selected: active.top >= box.top - 1 && active.bottom <= box.bottom + 1,
          height: box.height,
        };
      });
      assert.ok(position.fits && position.attached && position.selected && position.edge <= 7 && position.height > 32, JSON.stringify(position));
      if (below !== undefined) assert.equal(position.below, below, JSON.stringify(position));
      assert.ok(await input.evaluate(el => el === document.activeElement));
    };
    await page.goto(preview.url + "/#/welcome?ws=pagination");
    await input.fill("@");
    await list.waitFor();
    await shot("home");
    await check(list, true);
    await input.press("ArrowUp");
    await check(list);
    await input.press("ArrowDown");
    await check(list);
    await input.press("Escape");
    await list.waitFor({ state: "hidden" });
    await input.fill("/");
    await check(page.locator('.native-chat-composer-card [role="listbox"]'));
    await input.press("Escape");
    await input.fill("");
    const chat = await post(preview.url, "chat/create", { workspaceId: "pagination", provider: "codex", title: "New chat" });
    await page.goto(preview.url + "/#screen=workspaces&ws=pagination&tab=chat:" + chat.id);
    await page.locator('[data-chat-thread="' + chat.id + '"] .chat-start').waitFor();
    await page.setViewportSize({ width: 920, height: 480 });
    await input.fill("@article");
    await check(list);
    await shot("new-chat");
    await page.setViewportSize({ width: 1360, height: 820 });
    await check(list);
    await list.getByRole("option", { name: /chapter-/ }).first().click();
    await input.locator("[data-native-chat-file-reference]").waitFor();
    await list.waitFor({ state: "hidden" });
    await page.goto(preview.url + "/#screen=workspaces&ws=pagination&tab=chat:search");
    await page.locator('[data-chat-thread="search"]:not([data-parked] *, .chat-layer[inert] *):visible').waitFor();
    await input.fill("@");
    await check(list, false);
    await shot("conversation");
    await input.press("Escape");
    assert.deepEqual(errors, []);
    console.log("Home, commands, new chat, resize, file attachment, keyboard selection and conversation passed.");
  } catch (e) {
    await shot("failure");
    throw e;
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
