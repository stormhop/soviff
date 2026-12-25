const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { openChat, post } = require("./lib/workspace-smoke.cjs");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");

async function smoke() {
  const preview = await startTempPreview("soviff-chat-reply-");
  const { dir, url } = preview;
  const repo = path.join(dir, "project");
  const binary = path.join(dir, "fakeagent");
  const scenario = path.join(dir, "scenario.jsonl");
  let browser;
  try {
    await fs.mkdir(repo);
    execFileSync("git", ["init", "-qb", "main", repo]);
    execFileSync("go", ["build", "-o", binary, "./cmd/fakeagent"], { cwd: "apps/desktop" });
    const longAnswer = Array.from({ length: 70 }, (_, index) => `Long response line ${index + 1}`).join("\n\n") + "\nEND_OF_LONG_REPLY";
    await fs.writeFile(scenario, [
      { op: "text_delta", text: longAnswer },
      { op: "turn_separator" },
      { op: "text_delta", text: "Follow-up completed" },
      { op: "turn_separator" },
      { op: "text_delta", text: "User reply completed" },
    ].map((step) => JSON.stringify(step)).join("\n") + "\n");
    await post(url, "agent/configure", {
      agent: { providers: [{ id: "fake", kind: "fake", name: "Test agent", binary, scenario, model: "fake-pro" }] },
    });
    await post(url, "settings/set", { patch: { uiLanguage: "en", themeMode: "light", generatedChatTitles: false, onboarding: { done: true } } });
    browser = await (process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium).launch();
    const page = await browser.newPage({ locale: "en-US", viewport: { width: 1280, height: 820 } });
    page.setDefaultTimeout(12000);
    const sends = [];
    page.on("request", (request) => {
      if (request.url().endsWith("/api/thread/send")) sends.push(request.postDataJSON());
    });
    const { composer } = await openChat(page, url, repo, { provider: "fake" });
    const feed = page.locator("[data-native-chat-scroll]:not([data-parked] *, .chat-layer[inert] *):visible");

    await composer.fill("First prompt");
    await composer.press("Enter");
    const longMessage = feed.locator('[data-native-chat-message-author="agent"]').filter({ hasText: "END_OF_LONG_REPLY" });
    await longMessage.waitFor();
    await feed.evaluate((element) => { element.scrollTop = element.scrollHeight; });
    await page.waitForFunction(() => {
      const feed = document.querySelector("[data-native-chat-scroll]");
      return feed.scrollTop > feed.clientHeight;
    });
    const scrollToTop = longMessage.locator("[data-native-chat-scroll-to-top]");
    await scrollToTop.click();
    const position = await longMessage.evaluate((message) => ({
      top: message.getBoundingClientRect().top,
      viewport: message.closest("[data-native-chat-scroll]").getBoundingClientRect().top,
    }));
    assert.ok(position.top >= position.viewport - 2 && position.top < position.viewport + 40, JSON.stringify(position));

    await longMessage.locator("[data-native-chat-reply-action]").click();
    await page.locator("[data-native-chat-reply-strip]").getByText("Long response line 1", { exact: false }).waitFor();
    await page.getByRole("button", { name: "Show the original message" }).click();
    await page.waitForFunction(() => {
      const row = document.querySelector('[data-native-chat-message-author="agent"]');
      const top = row.getBoundingClientRect().top - row.closest("[data-native-chat-scroll]").getBoundingClientRect().top;
      return top >= -2 && top < 40;
    });
    await composer.fill("Keep the first line");
    await page.reload();
    const restoredComposer = page.locator("[data-native-chat-prompt-editor]:not([data-parked] *, .chat-layer[inert] *):visible");
    const replyStrip = page.locator("[data-native-chat-reply-strip]");
    await replyStrip.getByText("Long response line 1", { exact: false }).waitFor();
    await restoredComposer.fill("Keep the first line");
    await restoredComposer.press("Enter");
    await feed.getByText("Follow-up completed", { exact: true }).waitFor();
    const excerpt = Array.from(longAnswer).slice(0, 499).join("").trimEnd() + "…";
    const quoted = excerpt.split("\n").map((line) => line.trim() ? `> ${line}` : ">").join("\n");
    assert.equal(sends.at(-1).prompt, `> Replying to the earlier message from Test agent:\n${quoted}\n\nKeep the first line`);

    const sent = feed.locator('[data-native-chat-message-author="user"]').filter({ hasText: "Keep the first line" });
    await sent.locator("[data-native-chat-quoted-reply]").waitFor();
    assert.doesNotMatch(await sent.innerText(), /Replying to the earlier message from/);
    await sent.locator("[data-native-chat-reply-action]").click();
    assert.equal(await page.locator("[data-native-chat-reply-strip]").getByText("Keep the first line", { exact: true }).count(), 1);
    await page.getByRole("button", { name: "Cancel reply" }).click();
    await sent.getByRole("button", { name: "Edit & resend" }).click();
    await page.locator("[data-native-chat-reply-strip]").getByText("Long response line 1", { exact: false }).waitFor();
    assert.equal(await composer.innerText(), "Keep the first line");
    await page.getByRole("button", { name: "Cancel reply" }).click();
    const ownPrompt = feed.locator('[data-native-chat-message-author="user"]').filter({ hasText: "First prompt" });
    await ownPrompt.hover();
    await ownPrompt.locator("[data-native-chat-reply-action]").click();
    await page.locator("[data-native-chat-reply-strip]").getByText("First prompt", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Cancel reply" }).click();
    await page.locator("[data-native-chat-reply-strip]").waitFor({ state: "detached" });
    await composer.fill("Normal prompt after cancel");
    await composer.press("Enter");
    await feed.getByText("User reply completed", { exact: true }).waitFor();
    assert.equal(sends.at(-1).prompt, "Normal prompt after cancel");
    assert.equal(await page.locator("[data-native-chat-reply-strip]").count(), 0);
    console.log("PASS: reply target survives reload, sends the exact quoted context, cancels cleanly, and scroll-to-top reveals the selected long response.");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
