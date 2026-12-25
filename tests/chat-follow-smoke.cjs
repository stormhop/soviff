const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const playwright = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { openChat, post } = require("./lib/workspace-smoke.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-chat-follow-");
  const { dir, url } = preview;
  const repo = path.join(dir, "follow-fixture");
  const binary = path.join(dir, "fakeagent");
  const scenario = path.join(dir, "scenario.jsonl");
  let browser;
  try {
    await fs.mkdir(repo);
    execFileSync("git", ["init", "-qb", "main", repo]);
    execFileSync("go", ["build", "-o", binary, "./cmd/fakeagent"], {
      cwd: "apps/desktop",
    });
    const chunk =
      "Streaming response text updates the transcript while its width and height change. ".repeat(
        4,
      );
    const steps = [];
    for (let i = 0; i < 32; i++) {
      steps.push({ op: "text_delta", text: `Segment ${i}. ${chunk}` });
      steps.push({ op: "sleep", ms: 115 });
    }
    steps.push({ op: "text_delta", text: "INITIAL_TURN_END" });
    steps.push({ op: "turn_separator" });
    steps.push({ op: "text_delta", text: "SECOND_TURN_END" });
    await fs.writeFile(
      scenario,
      steps.map((step) => JSON.stringify(step)).join("\n") + "\n",
    );
    await post(url, "agent/configure", {
      agent: {
        providers: [
          {
            id: "fake",
            kind: "fake",
            name: "Test",
            binary,
            scenario,
            model: "fake-pro",
          },
        ],
      },
    });
    await post(url, "settings/set", {
      patch: {
        uiLanguage: "en",
        generatedChatTitles: false,
        onboarding: { done: true },
      },
    });
    browser =
      await playwright[
        process.env.REVIEW_BROWSER === "webkit" ? "webkit" : "chromium"
      ].launch();
    const page = await browser.newPage({
      viewport: { width: 1470, height: 900 },
      reducedMotion: "reduce",
    });
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const { composer, workspace, thread } = await openChat(page, url, repo, {
      provider: "fake",
    });
    const feed = page.locator("[data-native-chat-scroll]:not([data-parked] *, .chat-layer[inert] *):visible").last();
    const metrics = () =>
      feed.evaluate((el) => ({
        top: el.scrollTop,
        end: el.scrollHeight - el.scrollTop - el.clientHeight,
        height: el.scrollHeight,
        view: el.clientHeight,
      }));
    const atBottom = async () => {
      const value = await metrics();
      assert.ok(value.end <= 16, JSON.stringify(value));
      assert.equal(
        await page
          .locator('[data-native-chat-jump-latest][data-shown="true"]')
          .count(),
        0,
      );
      return value;
    };
    const waitAtBottom = async () => {
      let consecutive = 0;
      for (let attempt = 0; attempt < 30; attempt++) {
        const value = await metrics();
        const jumpVisible =
          (await page
            .locator('[data-native-chat-jump-latest][data-shown="true"]')
            .count()) > 0;
        consecutive = value.end <= 16 && !jumpVisible ? consecutive + 1 : 0;
        if (consecutive >= 3) return atBottom();
        await page.waitForTimeout(50);
      }
      return atBottom();
    };
    await composer.fill("First streaming request");
    await composer.press("Enter");
    await feed.getByText("Segment 3.", { exact: false }).waitFor();
    const resized = [];
    for (const viewport of [
      { width: 1380, height: 670 },
      { width: 955, height: 610 },
      { width: 1470, height: 900 },
    ]) {
      await page.setViewportSize(viewport);
      resized.push(await waitAtBottom());
    }
    await feed.getByText("INITIAL_TURN_END", { exact: false }).waitFor();
    await waitAtBottom();
    const initialHeight = (await metrics()).height;
    await page.mouse.move(700, 390);
    await page.mouse.wheel(0, -420);
    await page.waitForFunction(() =>
      document.querySelector(
        '[data-native-chat-jump-latest][data-shown="true"]',
      ),
    );
    const readingPosition = await metrics();
    await composer.fill("Draft while reading");
    await page.waitForTimeout(180);
    const afterTyping = await metrics();
    assert.ok(afterTyping.end > 16, JSON.stringify(afterTyping));
    assert.ok(
      Math.abs(afterTyping.top - readingPosition.top) <= 2,
      JSON.stringify({ readingPosition, afterTyping }),
    );
    await composer.fill("Second user request");
    await composer.press("Enter");
    await page.getByText("SECOND_TURN_END", { exact: false }).waitFor();
    const afterSend = await waitAtBottom();
    assert.ok(initialHeight > resized[0].view);
    assert.deepEqual(errors, []);
    if (process.env.CHAT_FOLLOW_SCREENSHOT_DIR) {
      await fs.mkdir(process.env.CHAT_FOLLOW_SCREENSHOT_DIR, {
        recursive: true,
      });
      await page.screenshot({
        path: path.join(
          process.env.CHAT_FOLLOW_SCREENSHOT_DIR,
          `${process.env.REVIEW_BROWSER || "chromium"}.png`,
        ),
        fullPage: true,
      });
    }
    console.log(
      JSON.stringify({
        browser: process.env.REVIEW_BROWSER || "chromium",
        resized,
        readingPosition,
        afterTyping,
        afterSend,
      }),
    );
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
