const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { openChat, post } = require("./lib/workspace-smoke.cjs");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");

async function smoke() {
  const preview = await startTempPreview("soviff-chat-history-edit-");
  const { dir, url } = preview;
  const repo = path.join(dir, "project");
  const binary = path.join(dir, "fakeagent");
  const scenario = path.join(dir, "scenario.jsonl");
  let browser;
  try {
    await fs.mkdir(repo);
    execFileSync("git", ["init", "-qb", "main", repo]);
    execFileSync("go", ["build", "-o", binary, "./cmd/fakeagent"], { cwd: "apps/desktop" });
    await fs.writeFile(scenario, [
      { op: "text_delta", text: "First response" },
      { op: "turn_separator" },
      { op: "text_delta", text: "Second response" },
      { op: "turn_separator" },
      { op: "text_delta", text: "Third response" },
      { op: "turn_separator" },
      { op: "text_delta", text: "Fourth response" },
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
    const { thread, composer } = await openChat(page, url, repo, { provider: "fake" });
    const feed = page.locator("[data-native-chat-scroll]:not([data-parked] *, .chat-layer[inert] *):visible");
    for (const [index, response] of ["First response", "Second response", "Third response"].entries()) {
      await composer.fill(`Request ${index + 1}`);
      await composer.press("Enter");
      await feed.getByText(response, { exact: true }).waitFor();
    }

    const rewind = async (prompt) => {
      const message = feed.locator('[data-native-chat-message-author="user"]').filter({ hasText: prompt }).first();
      await message.getByRole("button", { name: "Rewind to here" }).click();
      const [response] = await Promise.all([
        page.waitForResponse("**/api/thread/rewind"),
        page.getByRole("dialog", { name: "Rewind to this prompt?" }).getByRole("button", { name: "Rewind", exact: true }).click(),
      ]);
      assert.equal(response.status(), 200, await response.text());
      await feed.getByText(prompt, { exact: true }).waitFor({ state: "detached" });
    };
    await rewind("Request 3");
    await page.reload();
    await composer.waitFor();
    await rewind("Request 2");
    const latest = (await post(url, "chat/read", { id: thread.id })).turns.filter((turn) => turn.status !== "reverted");
    assert.equal(latest.length, 1);
    const fork = feed.locator('[data-native-chat-message-author="agent"]').filter({ hasText: "First response" }).getByRole("button", { name: "Fork from this response" });
    const [forkResponse] = await Promise.all([page.waitForResponse("**/api/thread/fork"), fork.click()]);
    assert.equal(forkResponse.status(), 200, await forkResponse.text());
    const newThread = await forkResponse.json();
    assert.equal(newThread.turns.length, 1);
    const pane = page.locator(`[data-chat-thread="${newThread.thread.id}"]:not([data-parked] *, .chat-layer[inert] *):visible`);
    await pane.waitFor();
    await page.reload();
    await pane.waitFor();

    const canvas = await page.evaluate(() => {
      const element = document.createElement("canvas");
      element.width = 8;
      element.height = 8;
      const context = element.getContext("2d");
      context.fillStyle = "#d22";
      context.fillRect(0, 0, 8, 8);
      return element.toDataURL("image/png").split(",")[1];
    });
    const image = Buffer.from(canvas, "base64");
    const attach = async (name) => {
      const [chooser] = await Promise.all([
        page.waitForEvent("filechooser"),
        pane.getByRole("button", { name: "Attach file" }).click(),
      ]);
      await chooser.setFiles({ name, mimeType: "image/png", buffer: image });
      await page.getByRole("button", { name: `Preview ${name}` }).waitFor();
    };
    const activeComposer = pane.locator("[data-native-chat-prompt-editor]:not([data-parked] *, .chat-layer[inert] *):visible");
    await attach("original.png");
    await activeComposer.fill("Explain original image");
    await Promise.all([page.waitForResponse("**/api/thread/send"), activeComposer.press("Enter")]);
    await page.locator('[data-native-chat-message-author="user"]').filter({ hasText: "Explain original image" }).waitFor();
    await attach("draft.png");
    await activeComposer.fill("Unsaved draft text");
    const originalMessage = page.locator('[data-native-chat-message-author="user"]').filter({ hasText: "Explain original image" }).first();
    await originalMessage.hover();
    await originalMessage.getByRole("button", { name: "Edit & resend" }).click();
    await page.waitForFunction(() => Array.from(document.querySelectorAll("[data-native-chat-prompt-editor]")).some((el) => el.textContent === "Explain original image"));
    await page.getByRole("button", { name: "Preview original.png" }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Preview draft.png" }).count(), 0);
    const undo = page.getByRole("button", { name: "Restore previous draft" });
    await undo.click();
    await page.waitForFunction(() => Array.from(document.querySelectorAll("[data-native-chat-prompt-editor]")).some((el) => el.textContent === "Unsaved draft text"));
    await page.getByRole("button", { name: "Preview draft.png" }).waitFor();
    await page.reload();
    await pane.waitFor();
    await pane.getByRole("button", { name: "Preview draft.png" }).waitFor();
    await originalMessage.hover();
    await originalMessage.getByRole("button", { name: "Edit & resend" }).click();
    await pane.getByRole("button", { name: "Preview original.png" }).waitFor();
    await Promise.all([page.waitForResponse("**/api/thread/send"), activeComposer.press("Enter")]);
    const finalSend = sends.at(-1);
    assert.equal(finalSend.prompt, "Explain original image");
    assert.deepEqual(finalSend.attachments.map((item) => item.label), ["original.png"]);
    assert.equal(finalSend.attachments[0].content, canvas);
    const send = pane.getByRole("button", { name: "Send", exact: true });
    await send.waitFor();
    await attach("only.png");
    await Promise.all([page.waitForResponse("**/api/thread/send"), send.click()]);
    const imageOnly = pane.locator('[data-native-chat-message-author="user"]').filter({ has: page.getByRole("button", { name: /Open image only.png/ }) });
    await imageOnly.getByRole("button", { name: "Edit & resend" }).click();
    await pane.getByRole("button", { name: "Preview only.png" }).waitFor();
    await Promise.all([page.waitForResponse("**/api/thread/send"), send.click()]);
    assert.equal(sends.at(-1).prompt, sends.at(-2).prompt);
    assert.deepEqual(sends.at(-1).attachments, sends.at(-2).attachments);
    assert.deepEqual(sends.at(-1).attachments.map((item) => item.label), ["only.png"]);
    console.log("PASS: edit restores the historical attachment, draft undo restores the displaced draft, and repeated rewind plus fork use the current active turn.");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
