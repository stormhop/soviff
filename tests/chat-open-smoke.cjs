const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs/promises");
const path = require("node:path");
const playwright = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-chat-open-");
  const browser = await playwright[process.env.REVIEW_BROWSER || "webkit"].launch();
  try {
    const { dir, url } = preview;
    const repo = path.join(dir, "repo");
    const binary = path.join(dir, "fakeagent");
    execFileSync("git", ["init", "-qb", "main", repo]);
    execFileSync("go", ["build", "-o", binary, "./cmd/fakeagent"], { cwd: "apps/desktop" });
    const post = async (route, data = {}) => {
      const response = await fetch(url + "/api/" + route, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
      const text = await response.text();
      assert.equal(response.status, 200, route + " " + text);
      return JSON.parse(text);
    };
    const providers = [];
    for (const [id, text] of [["short", "Short answer."], ["long", Array.from({ length: 40 }, (_, i) => `Paragraph ${i} of a long answer.`).join("\n\n")]]) {
      const scenario = path.join(dir, id + ".jsonl");
      await fs.writeFile(scenario, JSON.stringify({ op: "text_delta", text }) + "\n");
      providers.push({ id, kind: "fake", name: id, binary, scenario, model: "fake-pro" });
    }
    await post("agent/configure", { agent: { providers } });
    await post("settings/set", { patch: { uiLanguage: "en", themeMode: "dark", generatedChatTitles: false, onboarding: { done: true } } });
    const project = await post("project/add", { path: repo });
    const [ws] = await post("workspaces/list", { projectId: project.id });
    const tabs = [];
    for (const [title, provider, prompts] of [["Long", "long", 1], ["Several", "short", 5], ["Single", "short", 1], ["Empty", "short", 0]]) {
      const thread = await post("chat/create", { workspaceId: ws.id, title, provider });
      for (let turn = 0; turn < prompts; turn++) {
        await post("thread/send", { id: thread.id, repo: thread.repo, prompt: "Question " + turn });
        for (let attempt = 0; ["starting", "running"].includes((await post("thread/get", { id: thread.id })).thread.status); attempt++) {
          assert.ok(attempt < 100, title + " did not finish");
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      }
      tabs.push({ id: "chat:" + thread.id, contentType: "agent-session", entityId: thread.id, label: title, customLabel: title, worktreeId: ws.id, groupId: "main", sortOrder: tabs.length, createdAt: Date.now() });
    }
    await post("workspace/layout/set", { workspaceId: ws.id, layout: { tabs, root: { type: "leaf", groupId: "main" }, groups: [{ id: "main", worktreeId: ws.id, activeTabId: tabs[0].id, tabOrder: tabs.map((tab) => tab.id) }], activeGroupId: "main" } });
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2, locale: "en-US" });
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(url + "/#screen=workspaces&ws=" + ws.id + "&tab=" + encodeURIComponent(tabs[0].id));
    const tab = (title) => page.locator(".workspace-tab").filter({ hasText: title });
    const composerFocused = () => page.waitForFunction(() => document.activeElement?.matches("[data-native-chat-prompt-editor]") && document.activeElement.checkVisibility());
    const gaps = {};
    for (const title of ["Long", "Several", "Single"]) {
      if (title !== "Long") await tab(title).getByRole("tab").click();
      await page.locator("[data-native-chat-scroll]:not([data-parked] *, .chat-layer[inert] *):visible [data-index]").first().waitFor();
      await composerFocused();
      await page.waitForTimeout(400);
      gaps[title] = await page.evaluate(() => {
        const feed = [...document.querySelectorAll("[data-native-chat-scroll]")].find((el) => el.checkVisibility() && !el.closest("[data-parked]"));
        const rows = [...feed.querySelectorAll("[data-index]")];
        const box = feed.getBoundingClientRect();
        return {
          overflows: feed.scrollHeight > feed.clientHeight,
          top: Math.round(rows[0].getBoundingClientRect().top - box.top),
          bottom: Math.round(box.bottom - rows.at(-1).getBoundingClientRect().bottom),
        };
      });
      if (process.env.REVIEW_SCREENSHOTS) {
        await fs.mkdir(process.env.REVIEW_SCREENSHOTS, { recursive: true });
        await page.screenshot({ path: path.join(process.env.REVIEW_SCREENSHOTS, title + ".png"), caret: "initial" });
      }
    }
    assert.equal(gaps.Long.overflows, true);
    assert.equal(gaps.Single.overflows, false);
    for (const [title, gap] of Object.entries(gaps)) {
      if (gap.overflows) assert.equal(gap.bottom, 32, title + " leaves space below the last answer: " + JSON.stringify(gaps));
      else assert.equal(gap.top, 40, title + " does not start at the top: " + JSON.stringify(gaps));
    }
    assert.equal(await page.locator(".native-chat-prompt:not([data-parked] *, .chat-layer[inert] *):visible").evaluate((el) => getComputedStyle(el).willChange), "transform");

    async function checkHint(name) {
      const box = () => page.evaluate(() => {
        const prompt = [...document.querySelectorAll(".native-chat-prompt")].find((el) => el.checkVisibility() && !el.closest("[data-parked]"));
        const measure = (el) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          const style = getComputedStyle(el);
          return { top: Math.round(range.getClientRects()[0].top), size: style.fontSize, line: style.lineHeight };
        };
        const hint = [...prompt.querySelectorAll(".native-chat-prompt-hint span")].find((el) => el.checkVisibility() && !el.children.length);
        return measure(hint ?? prompt.querySelector("[contenteditable] p"));
      });
      const hint = await box();
      await page.keyboard.type("a");
      await page.locator(".native-chat-prompt-hint:not([data-parked] *, .chat-layer[inert] *):visible").waitFor({ state: "hidden" });
      assert.deepEqual(await box(), hint, name + ": typed text does not match the placeholder");
      await page.keyboard.press("Backspace");
    }
    await checkHint("Chat");
    await tab("Empty").getByRole("tab").click();
    await page.locator(".chat-start:not([data-parked] *, .chat-layer[inert] *):visible").waitFor();
    await composerFocused();
    await checkHint("New chat");
    await page.keyboard.type("First message");
    await page.keyboard.press("Enter");
    const sent = page.locator("[data-native-chat-scroll]:not([data-parked] *, .chat-layer[inert] *):visible");
    await sent.getByText("Short answer.", { exact: true }).waitFor();
    await page.waitForTimeout(400);
    await composerFocused();
    assert.equal(await sent.evaluate((el) => Math.round(el.querySelector("[data-index]").getBoundingClientRect().top - el.getBoundingClientRect().top)), 40);

    await page.reload();
    await page.locator("[data-native-chat-scroll]:not([data-parked] *, .chat-layer[inert] *):visible [data-index]").first().waitFor();
    await page.mouse.move(600, 500);
    await tab("Empty").hover();
    const next = page.locator("[data-native-chat-scroll]").filter({ hasText: "Short answer." });
    await next.first().waitFor({ state: "attached" });
    assert.ok(await next.first().evaluate((el) => !!el.closest("[data-parked]")));
    await page.evaluate(() => {
      document.addEventListener("click", () => {
        const started = performance.now();
        const placeholders = new Set();
        const check = () => {
          const hint = [...document.querySelectorAll(".native-chat-prompt-hint")].find((el) => el.checkVisibility() && !el.closest("[data-parked]"));
          if (hint) placeholders.add(hint.innerText);
          const ready = document.querySelectorAll(".workspace-tab").length === 3 &&
            [...document.querySelectorAll("[data-native-chat-scroll] [data-index]")].some((el) => el.checkVisibility() && !el.closest("[data-parked]"));
          if (ready) window.closeResult = { ms: Math.round(performance.now() - started), placeholders: [...placeholders] };
          else requestAnimationFrame(check);
        };
        requestAnimationFrame(check);
      }, { once: true, capture: true });
    });
    await tab("Empty").locator(".tab-close").click();
    await page.waitForFunction(() => window.closeResult);
    const closed = await page.evaluate(() => window.closeResult);
    assert.ok(closed.ms < 250, "Closing a tab was slow: " + JSON.stringify(closed));
    await composerFocused();
    await page.route("**/api/chat/read", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 700));
      await route.continue();
    });
    await page.reload();
    const search = page.getByRole("button", { name: "Search", exact: true }).first();
    await search.focus();
    await page.locator("[data-native-chat-scroll]:not([data-parked] *, .chat-layer[inert] *):visible [data-index]").first().waitFor();
    await page.waitForTimeout(300);
    assert.equal(await search.evaluate((el) => el === document.activeElement), true, "Opening a chat took focus from another control");
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ gaps, closed }));
  } finally {
    await browser.close();
    await preview.close();
  }
}

smoke().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
