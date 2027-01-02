const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { post } = require("./lib/workspace-smoke.cjs");

async function checkReadingPosition(preview, page, chat) {
  await page.goto("about:blank");
  const demo = (await fs.readdir(preview.state)).find((name) => name.startsWith("demo-"));
  execFileSync("sqlite3", [path.join(preview.state, demo, "soviff.db")], {
    input: `
      PRAGMA trusted_schema=ON;
      BEGIN;
      UPDATE threads SET status='completed' WHERE id='search';
      UPDATE turns SET status='completed' WHERE id='turn-search';
      WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<90)
      INSERT INTO turns(id,thread_id,turn_index,status,started_at,ended_at)
      SELECT 'read-'||i,'search',i,'completed','2026-01-01T10:00:00Z','2026-01-01T10:01:00Z' FROM n;
      WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<180)
      INSERT INTO items(id,thread_id,turn_id,seq_order,kind,status,payload_json)
      SELECT 'message-'||i,'search','read-'||((i+1)/2),10+i,iif(i%2,'user_message','assistant_message'),'completed',
      json_object('text','Message '||i||' · Inspect the workspace and review the changes to the first page of search results.') FROM n;
      COMMIT;`,
  });
  await page.goto(chat);
  const viewport = page.locator("[data-native-chat-scroll]:visible").first();
  await viewport.getByText(/^Message 180 /).waitFor();
  await viewport.hover();
  await page.mouse.wheel(0, -2500);
  await page.waitForFunction(() => {
    const el = document.querySelector("[data-native-chat-scroll]");
    return el.scrollHeight - el.clientHeight - el.scrollTop > 1500;
  });
  const visible = () => viewport.evaluate(async (el) => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const bounds = el.getBoundingClientRect();
    return [...el.querySelectorAll("[data-index]")].filter((row) => {
      const box = row.getBoundingClientRect();
      return box.bottom > bounds.top && box.top < bounds.bottom;
    }).map((node) => node.innerText.match(/Message \d+/)?.[0]).filter(Boolean);
  });
  const anchor = (await visible())[1];
  assert.ok(anchor);
  for (const chatFontSize of [18, 10]) {
    await post(preview.url, "settings/set", { patch: { chatFontSize } });
    await page.waitForFunction((px) =>
      getComputedStyle(document.querySelector("[data-native-chat-prompt-editor]")).fontSize === px, chatFontSize + "px");
    assert.ok((await visible()).includes(anchor), anchor + " should stay visible at " + chatFontSize + "px");
  }
}

async function smoke() {
  const preview = await startTempPreview("soviff-font-sizes-", process.env, { fixture: "demo" });
  let browser;
  try {
    browser = await (process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium).launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(7500);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const shots = process.env.SMOKE_SHOTS;
    if (shots) await fs.mkdir(shots, { recursive: true });
    const first = (selector) => page.locator(selector).first();
    const size = async (selector, px) => {
      const node = first(selector);
      await node.waitFor();
      assert.equal(await node.evaluate((el) => getComputedStyle(el).fontSize), px + "px", selector);
    };
    const save = async (key, action) => {
      const response = page.waitForResponse((r) =>
        r.url().endsWith("/api/settings/set") && key in r.request().postDataJSON().patch,
      );
      await action();
      assert.ok((await response).ok());
    };
    const chat = preview.url + "/#screen=workspaces&ws=pagination&tab=chat:search";
    const open = async (section) => {
      await page.goto(preview.url + "/#screen=settings&sec=" + section);
      await page.locator(section === "appearance" ? "#interface-font-size" : "#chat-font-size").waitFor();
    };
    const initial = await post(preview.url, "settings/get");
    for (const [lang, mode] of [["ru", "light"], ["en", "dark"]]) {
      const shot = async (name) => {
        if (!shots) return;
        await page.evaluate(() => document.fonts.ready);
        await page.mouse.move(1, 1);
        await page.screenshot({ path: path.join(shots, lang + "-" + name + ".png"), animations: "disabled" });
      };
      const chatSizes = async (ui, text, tab) => {
        await size("[data-native-chat-prompt-editor]:visible", text);
        await size(".hk-window", ui);
        await size(".native-chat-prompt-hint:visible", text);
        await size("[data-native-chat-user-message]:visible", text);
        await size(".native-chat-markdown p:visible", text);
        await size(".workspace-tab[data-active=true] .tab-name", tab);
      };
      await page.goto("about:blank");
      await post(preview.url, "settings/set", { patch: { uiLanguage: lang, themeMode: mode, onboarding: { done: true } } });
      await page.goto(chat);
      await chatSizes(11, 12, 11);
      await first(".scm-file .rs-path").waitFor();
      await first("[data-native-chat-prompt-editor]:visible").click();
      await shot("default");
      await open("appearance");
      const ui = page.getByRole("spinbutton", { name: lang === "ru" ? "Размер шрифта интерфейса" : "Interface font size" });
      assert.equal(await ui.inputValue(), "11");
      await shot("interface-default");
      await save("uiFontSize", () => ui.press("ArrowDown"));
      await size("#interface-font-size label", 10);
      await shot("appearance");
      await open("chat-ui");
      const text = page.getByRole("spinbutton", { name: lang === "ru" ? "Размер шрифта чата" : "Chat font size" });
      assert.equal(await text.inputValue(), "12");
      await size(".settings-sample .mx-auto", 12);
      await text.fill("19");
      await text.press("Enter");
      await page.locator("#chat-font-size [role=alert]").waitFor();
      await size(".settings-sample .mx-auto", 12);
      await text.fill("18");
      await save("chatFontSize", () => text.press("Enter"));
      await size(".settings-sample .mx-auto", 18);
      await size("#chat-font-size label", 10);
      await shot("chat-settings");
      await page.goto(chat);
      await chatSizes(10, 18, 10);
      await shot("large-chat");
      await page.reload();
      await chatSizes(10, 18, 10);
      const saved = await post(preview.url, "settings/get");
      assert.equal(saved.codeFontSize, initial.codeFontSize);
      assert.equal(saved.terminalSize, initial.terminalSize);
      await open("appearance");
      await ui.fill("14");
      await save("uiFontSize", () => ui.press("Enter"));
      await size("#interface-font-size label", 14);
      await page.setViewportSize({ width: 940, height: 680 });
      await shot("large-interface");
      await open("chat-ui");
      await size(".settings-sample .mx-auto", 18);
      await save("chatFontSize", () => page.locator("#chat-font-size .settings-reset").click());
      await size(".settings-sample .mx-auto", 12);
      await page.goto(chat);
      await chatSizes(14, 12, 13);
      await shot("narrow");
      await page.goto(preview.url + "/#screen=projectless");
      await size(".chat-start [data-native-chat-prompt-editor]:visible", 12);
      await open("appearance");
      await save("uiFontSize", () => page.locator("#interface-font-size .settings-reset").click());
      await size("#interface-font-size label", 11);
      await page.setViewportSize({ width: 1440, height: 900 });
      await open("chat-ui");
      await shot("chat-default");
    }
    await checkReadingPosition(preview, page, chat);
    assert.deepEqual(errors, []);
    console.log("Independent interface and chat sizes, live preview, validation, reload and reset passed");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch((e) => { console.error(e); process.exitCode = 1; });
