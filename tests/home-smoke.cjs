const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { post } = require("./lib/workspace-smoke.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-home-");
  const { dir, url } = preview;
  const repo = path.join(dir, "Atlas");
  const plain = path.join(dir, "Notes");
  const binary = path.join(dir, "fakeagent");
  const scenario = path.join(dir, "scenario.jsonl");
  let browser, page;
  const shot = async (name) => {
    if (!process.env.REVIEW_SCREENSHOTS || !page) return;
    await fs.mkdir(process.env.REVIEW_SCREENSHOTS, { recursive: true });
    await page.screenshot({ animations: "disabled", path: path.join(process.env.REVIEW_SCREENSHOTS, name + ".png") });
  };
  try {
    execFileSync("git", ["init", "-qb", "main", repo]);
    await fs.mkdir(plain);
    execFileSync("go", ["build", "-o", binary, "./cmd/fakeagent"], { cwd: "apps/desktop" });
    await fs.writeFile(scenario, JSON.stringify({ op: "text_delta", text: "Home test reply" }) + "\n");
    await post(url, "agent/configure", {
      agent: { providers: [{ id: "fake", kind: "fake", name: "Test", binary, scenario, model: "fake-pro" }] },
    });
    await post(url, "settings/set", { patch: {
      provider: "fake", automaticAgent: false, uiLanguage: "en", generatedChatTitles: false, onboarding: { done: true },
    } });
    const add = async (folder) => {
      const project = await post(url, "project/add", { path: folder });
      return (await post(url, "workspaces/list", { projectId: project.id }))[0];
    };
    const git = await add(repo);
    const notes = await add(plain);
    browser = await (process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium).launch();
    page = await browser.newPage({ viewport: { width: 1320, height: 840 }, locale: "en-US", reducedMotion: "reduce" });
    page.setDefaultTimeout(7500);
    const errors = [], created = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("request", r => {
      if (r.url().endsWith("/api/chat/create")) created.push(r.postDataJSON().workspaceId);
    });
    const button = name => page.getByRole("button", { name, exact: true });
    const input = page.locator("[data-native-chat-prompt-editor]:not([data-parked] *, .chat-layer[inert] *):visible");
    const home = page.locator("[data-welcome-workspace]");
    const choose = async (name) => {
      await button("Choose project for new chat").click();
      await page.getByRole("menuitem", { name, exact: true }).click();
      await home.locator(".home-context-trigger").first().filter({ hasText: name }).waitFor();
    };
    await page.goto(url + "/#/welcome?ws=" + git.id);
    await home.locator("[data-native-chat-prompt-editor]:focus").waitFor();
    await button("Review changes").click();
    assert.match(await input.textContent(), /regressions/);
    await page.keyboard.press("ControlOrMeta+Shift+h");
    await page.locator(".session-history").waitFor();
    await page.keyboard.press("ControlOrMeta+Shift+e");
    await page.locator(".session-history").waitFor({ state: "detached" });
    await choose("Notes");
    assert.equal(await home.getAttribute("data-welcome-workspace"), notes.id);
    assert.equal(await input.textContent(), "");
    assert.equal(await home.getByRole("button", { name: "New workspace" }).count(), 0);
    await button("Summarize this project").click();
    await page.reload();
    await input.filter({ hasText: "project structure" }).waitFor();
    await choose("Atlas");
    await input.filter({ hasText: "regressions" }).waitFor();
    assert.deepEqual(created, []);
    const response = page.waitForResponse("**/api/thread/send");
    await button("Send").click();
    const sent = await response;
    assert.equal(sent.status(), 200, await sent.text());
    const { thread } = await sent.json();
    assert.equal(thread.workspaceId, git.id);
    await page.locator('[data-chat-thread="' + thread.id + '"]').getByText("Home test reply").waitFor();
    assert.deepEqual(created, [git.id]);
    assert.equal(await page.locator(".chat-start:not([data-parked] *, .chat-layer[inert] *):visible").count(), 0);
    await button("Home").click();
    await home.locator(".recent-chat-row").first().waitFor();
    assert.equal(await home.locator(".home-context-trigger").count(), 2);
    await home.locator(".home-footer").waitFor();
    await shot("home");
    assert.equal(await input.textContent(), "");
    await choose("Notes");
    await input.filter({ hasText: "project structure" }).waitFor();
    await home.locator(".recent-chats-filter").getByRole("button", { name: "Notes" }).click();
    assert.equal(await home.locator(".recent-chat-row").count(), 0);
    await button("All projects").click();
    await home.locator(".recent-chat-row").first().click();
    await page.locator('[data-chat-thread="' + thread.id + '"]').getByText("Home test reply").waitFor();
    const start = async (project) => {
      const row = page.locator(".ws-sidebar [data-row]").filter({ has: page.getByRole("button", { name: "Actions for " + project, exact: true }) }).first();
      await row.hover();
      await row.getByRole("button", { name: "New chat in " + project, exact: true }).click();
      const [response] = await Promise.all([
        page.waitForResponse("**/api/chat/create"),
        page.getByRole("menuitem", { name: "Test", exact: true }).click(),
      ]);
      assert.ok(response.ok());
      return response.json();
    };
    assert.equal(await page.locator(".shell-titlebar").getByRole("button", { name: "New chat", exact: true }).count(), 0);
    const empty = await start("Atlas");
    assert.equal(empty.workspaceId, git.id);
    const chatStart = page.locator('[data-chat-thread="' + empty.id + '"] .chat-start');
    await chatStart.locator("[data-native-chat-prompt-editor]:focus").waitFor();
    const context = chatStart.locator(".home-context");
    await context.getByText("Atlas", { exact: true }).waitFor();
    await context.getByText("main", { exact: true }).waitFor();
    assert.equal(await context.locator("button, [role=button], [aria-haspopup]").count(), 0);
    assert.equal(await chatStart.locator(".recent-chats, .home-footer").count(), 0);
    await chatStart.getByRole("button", { name: "Find tests", exact: true }).waitFor();
    await shot("new-chat");
    await button("Find tests").click();
    await button("Send").click();
    await page.locator('[data-chat-thread="' + empty.id + '"]').getByText("Home test reply").waitFor();
    await button("Home").click();
    await choose("Notes");
    const note = await start("Notes");
    assert.equal(note.workspaceId, notes.id);
    await page.locator('[data-chat-thread="' + note.id + '"] [data-native-chat-prompt-editor]:focus').waitFor();
    assert.deepEqual(created, [git.id, git.id, notes.id]);
    assert.deepEqual(errors, []);
    console.log("Home, project drafts, prompts, recent chats, send and new chat passed.");
  } catch (error) {
    await shot("home-error");
    throw error;
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
