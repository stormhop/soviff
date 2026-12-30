const assert = require("node:assert/strict");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { openWorkspaceChat, post } = require("./lib/workspace-smoke.cjs");

async function run() {
  const preview = await startTempPreview("soviff-jira-chat-", process.env, { fixture: "jira" });
  const { url } = preview;
  const shots = process.env.SHOTS;
  let browser;
  try {
    const title = "Numeric fields with an enumeration of allowed values cause a server error during sign-in to the application";
    const prompt = "Check the validation rules and suggest a fix.";
    await post(url, "settings/set", { patch: { uiLanguage: "en", themeMode: "light", generatedChatTitles: false } });
    const update = await post(url, "jira/update", { jira: { key: "APP-4120", siteId: "server:demo", update: { title } } });
    assert.ok(update.ok);
    browser = await (process.env.WEBKIT ? webkit : chromium).launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 840 } });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const { composer: field, thread } = await openWorkspaceChat(page, url, { id: "beacon-main" }, { title: "Other chat", provider: "codex" });
    const composer = field.and(page.locator('[contenteditable="true"]'));
    await composer.fill("Keep this draft");
    await page.goto(url + "/#screen=tasks");
    await page.getByRole("option", { name: "Atlas Kanban", exact: true }).click();
    await page.getByRole("button", { name: "Open APP-4120", exact: true }).click();
    await page.locator(".jira-page-body").getByRole("button", { name: "Start chat", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "New chat for APP-4120" });
    await dialog.getByRole("button", { name: /^Repository/ }).click();
    await page.getByRole("combobox", { name: "Search repositories" }).fill("beac");
    await page.getByRole("option", { name: /Beacon/ }).click();
    await dialog.locator("textarea").fill(prompt);
    await dialog.getByRole("button", { name: "Start chat", exact: true }).click();
    const chip = page.locator("[data-native-chat-user-message] .attach-chip:visible").filter({ hasText: title });
    await chip.waitFor();
    const chat = page.locator("[data-chat-thread]:visible").filter({ has: chip });
    const id = await chat.getAttribute("data-chat-thread");
    const other = page.getByRole("tab", { name: thread.title, exact: true });
    await other.waitFor();
    async function checkAttachment(name) {
      await chip.waitFor();
      const key = chat.locator(".jira-chat-issue").getByText("APP-4120", { exact: true });
      const status = chat.locator(".jira-chat-bar .jira-status-button");
      await status.waitFor();
      const keyBox = await key.boundingBox();
      const statusBox = await status.boundingBox();
      assert.ok(keyBox.x + keyBox.width <= statusBox.x, "Issue key overlaps status in " + name);
      await chat.locator("[data-native-chat-scroll]").evaluate((el) => { el.scrollTop = 0; });
      if (shots) await chat.screenshot({ path: shots + "/" + name + ".png", animations: "disabled" });
      const bounds = await chip.evaluate((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        const content = range.getBoundingClientRect();
        const box = element.getBoundingClientRect();
        const bubble = element.closest("[data-native-chat-user-message]").getBoundingClientRect();
        return { top: box.top - content.top, bottom: content.bottom - box.bottom,
          left: Math.max(box.left - content.left, bubble.left - box.left),
          right: Math.max(content.right - box.right, box.right - bubble.right) };
      });
      assert.ok(Object.values(bounds).every((value) => value <= 1), JSON.stringify({ name, bounds }));
    }
    for (const [uiLanguage, themeMode, width] of [
      ["en", "light", 1280], ["en", "dark", 900], ["ru", "light", 1280], ["ru", "dark", 900],
    ]) {
      await post(url, "settings/set", { patch: { uiLanguage, themeMode } });
      await page.setViewportSize({ width, height: 840 });
      await page.reload();
      await checkAttachment(uiLanguage + "-" + themeMode);
    }
    await composer.fill("Current draft");
    const answer = chat.locator('[data-native-chat-message-author="agent"] p').filter({ hasText: prompt }).first();
    await answer.dblclick({ position: { x: 10, y: 8 } });
    const quote = page.getByRole("button", { name: "Добавить в чат", exact: true });
    await quote.waitFor();
    const selected = await page.evaluate(() => getSelection().toString());
    assert.equal(selected.trim(), "Echo");
    await quote.click();
    await quote.waitFor({ state: "hidden" });
    if (shots) await page.screenshot({ path: shots + "/quote.png", animations: "disabled" });
    assert.equal(await composer.evaluate((el) => el.closest("[data-chat-thread]").dataset.chatThread), id);
    assert.deepEqual(await composer.locator("p").allTextContents(), ["Current draft", "", "> " + selected, ""]);
    await other.click();
    assert.equal(await composer.evaluate((el) => el.closest("[data-chat-thread]").dataset.chatThread), thread.id);
    assert.equal(await composer.innerText(), "Keep this draft");
    await other.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Разделить вправо", exact: true }).click();
    await page.locator(".workspace-divider").waitFor();
    await checkAttachment("split");
    await chat.getByRole("button", { name: "Списать время", exact: true }).click();
    const work = page.getByRole("dialog", { name: "Работа" });
    await work.waitFor();
    await page.keyboard.press("Escape");
    await work.waitFor({ state: "hidden" });
    const sourceField = chat.locator("[data-native-chat-prompt-editor]");
    await sourceField.fill("Split draft");
    const otherField = page.locator(`[data-chat-thread="${thread.id}"] [data-native-chat-prompt-editor]`);
    await otherField.click();
    await answer.dblclick({ position: { x: 10, y: 8 } });
    await quote.waitFor();
    const feed = chat.locator("[data-native-chat-scroll]");
    await feed.dispatchEvent("scroll");
    await quote.click();
    assert.deepEqual(await sourceField.locator("p").allTextContents(), ["Split draft", "", "> " + selected, ""]);
    assert.equal(await otherField.innerText(), "Keep this draft");
    if (shots) await page.screenshot({ path: shots + "/split-quote.png", animations: "disabled" });
    await answer.dblclick({ position: { x: 10, y: 8 } });
    await quote.waitFor();
    await feed.evaluate((el) => { el.scrollTop += el.scrollTop > 40 ? -40 : 40; });
    await quote.waitFor({ state: "hidden" });
    assert.deepEqual(errors, []);
    console.log("Jira attachment fits its bubble and selected text stays in the source chat.");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
