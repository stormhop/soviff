const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const engines = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { repo, seed } = require("./lib/performance.cjs");

async function main() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "soviff-navigation-home-"));
  const env = { HOME: home, PATH: "/usr/bin:/bin:/usr/sbin:/sbin", LANG: "en_US.UTF-8" };
  let preview, browser;
  try {
    preview = await startTempPreview("soviff-navigation-", env);
    const { url, dir, state } = preview;
    async function post(method, data = {}) {
      const response = await fetch(url + "/api/" + method, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      const value = await response.text();
      assert.equal(response.status, 200, method + " " + value.slice(0, 100));
      return JSON.parse(value);
    }
    await post("settings/set", { patch: { uiLanguage: "en", onboarding: { done: true } } });
    async function project(name, count) {
      const root = repo(path.join(dir, name), 100, env);
      const project = await post("project/add", { path: root });
      const [ws] = await post("workspaces/list", { projectId: project.id });
      const tabs = [];
      const add = (id, contentType, entityId) => tabs.push({
        id, contentType, entityId, label: name + " " + tabs.length,
        worktreeId: ws.id, groupId: "main", sortOrder: tabs.length, createdAt: Date.now(),
      });
      for (let i = 0; i < count; i++) {
        const { id } = await post("chat/create", { workspaceId: ws.id, title: name + i, provider: "fake" });
        seed(path.join(state, "soviff.db"), id, 1000);
        add("chat:" + id, "agent-session", id);
      }
      if (count > 1) {
        add("file", "editor", "src/p0/1.ts");
        add("change", "diff", "file:diff:unstaged::src/p0/0.ts");
      }
      await post("workspace/layout/set", {
        workspaceId: ws.id,
        layout: {
          tabs,
          root: { type: "leaf", groupId: "main" },
          groups: [{ id: "main", worktreeId: ws.id, activeTabId: tabs[0].id, tabOrder: tabs.map(t => t.id) }],
          activeGroupId: "main",
        },
      });
      return { id: ws.id, root, tabs };
    }
    const a = await project("Alpha", 5);
    const b = await project("Beta", 1);
    const c = await project("Gamma", 1);
    browser = await engines[process.env.REVIEW_BROWSER || "webkit"].launch();
    const page = await browser.newPage({ viewport: { width: 1540, height: 1000 } });
    page.setDefaultTimeout(10000);
    const errors = [];
    const calls = [];
    await page.addInitScript(() => {
      window.clipboardWrites = 0;
      if (navigator.clipboard?.write) {
        Object.defineProperty(navigator.clipboard, "write", {
          value: async () => { window.clipboardWrites++; },
        });
      }
    });
    page.on("pageerror", e => errors.push(e.message));
    page.on("request", r => {
      if (r.url().includes("/api/")) calls.push(r.url().split("/api/").pop());
    });
    const first = a.tabs[0];
    await page.goto(url + "/#screen=workspaces&ws=" + a.id + "&tab=" + first.id);
    await page.waitForFunction(() => document.body.innerText.includes("Sample 999 unique-row"));
    await page.waitForTimeout(2000);
    const samples = [];
    async function switchTo(test, workspace, index, mode = "tab") {
      const tab = workspace.tabs[index];
      const button = mode === "tab" ? '[data-tab-id="' + tab.id + '"] [role=tab]'
        : mode === "branch" ? '[data-workspace-card="' + workspace.id + '"] .ws-branch-heading'
        : '[data-sidebar-chat="' + tab.entityId + '"]';
      if (tab.contentType === "diff") await page.locator(button).hover();
      const start = calls.length;
      const times = await page.evaluate(async ({ button, tab }) => {
        const tick = () => new Promise(resolve => requestAnimationFrame(() => resolve(performance.now())));
        const el = document.querySelector(button);
        if (!el) throw Error("Missing button " + button);
        const t = await tick();
        el.click();
        let active;
        for (let elapsed = 0; elapsed < 5000;) {
          elapsed = Math.round((await tick()) - t);
          if (!document.querySelector('[data-tab-id="' + tab.id + '"][data-active=true]')) continue;
          active ??= elapsed;
          if (tab.contentType === "agent-session") {
            const chat = document.querySelector('[data-chat-thread="' + tab.entityId + '"]');
            const editor = chat?.querySelector("[data-native-chat-prompt-editor]");
            if (!editor?.offsetWidth || !editor.isContentEditable || !chat.innerText.includes("Sample 999 unique-row")) continue;
          } else {
            const scope = tab.contentType === "diff" ? "[data-file-diff] .modified" : ".file-editor:not([data-file-diff])";
            if (![...document.querySelectorAll(scope + " .view-line")].some(row =>
              row.offsetWidth && row.textContent.replaceAll("\u00a0", " ").includes("value = 2"))) continue;
          }
          return { active, ready: elapsed };
        }
        throw Error("Tab did not render " + tab.id);
      }, { button, tab });
      await page.waitForTimeout(320);
      const requests = calls.slice(start);
      const count = key => requests.filter(k => k === key).length;
      const sample = { test, ...times, reads: count("chat/read"), pages: count("chat/page"), opens: count("project/open") };
      console.log(JSON.stringify(sample));
      samples.push(sample);
      assert.equal(sample.pages, 0, "Opening at the end loaded old messages");
      assert.ok(sample.reads <= 1, "Duplicate chat snapshot");
      if (test === "warm") assert.equal(sample.reads, 0);
      if (mode === "branch") assert.equal(sample.opens, 1, "Project must open exactly once");
    }
    await switchTo("cold", a, 1);
    for (let i = 0; i < 7; i++) await switchTo("warm", a, i % 2);
    for (let i = 2; i < 5; i++) await switchTo("cold", a, i);
    await switchTo("sidebar", a, 0, "chat");
    await switchTo("project", b, 0, "chat");
    for (let i = 0; i < 6; i++) await switchTo("branch", i % 2 ? b : a, 0, "branch");
    await switchTo("project", a, 0, "chat");
    await switchTo("file", a, 5);
    const editor = await page.locator(".editor-surface .monaco-editor:visible").first().elementHandle();
    await switchTo("diff", a, 6);
    const diff = await page.locator("[data-file-diff] .monaco-diff-editor:visible").first().elementHandle();
    const refreshed = page.waitForResponse(r => r.url().endsWith("/fs/read") &&
      r.request().postDataJSON().path === "src/p0/1.ts" && !!r.request().postDataJSON().expectedMtime);
    await switchTo("fileAgain", a, 5);
    assert.equal(await (await refreshed).json(), null);
    assert.ok(await editor.evaluate(el => !!el.offsetWidth));
    await switchTo("diffAgain", a, 6);
    assert.ok(await diff.evaluate(el => !!el.offsetWidth));
    fs.writeFileSync(path.join(a.root, "src/p0/1.ts"), "export const externalChange = 99;\n");
    await page.keyboard.press("Meta+Shift+[");
    await page.locator('.file-editor:visible:not([data-file-diff]) .view-line').filter({ hasText: "externalChange" }).first().waitFor();
    await switchTo("sidebar", a, 0, "chat");
    let release;
    const delayed = new Promise(resolve => { release = resolve; });
    await page.route("**/api/project/open", async route => {
      if (route.request().postDataJSON().repo === b.root) await delayed;
      await route.continue();
    });
    const lateResponse = page.waitForResponse(r => r.url().endsWith("/project/open") && r.request().postDataJSON().repo === b.root);
    try {
      await switchTo("pending", b, 0, "chat");
      await switchTo("latest", c, 0, "chat");
      assert.equal((await post("preferences")).repo, c.root);
    } finally {
      release();
    }
    await lateResponse;
    assert.equal((await post("preferences")).repo, c.root);
    assert.equal(await page.locator("[data-workspace-layout]:visible").getAttribute("data-workspace-layout"), c.id);
    assert.ok(await page.locator("[data-workspace-layout]").count() <= 2);
    assert.equal(await page.evaluate(() => window.clipboardWrites), 0, "Tab navigation tried to write to the clipboard");
    assert.deepEqual(errors, []);
    if (process.env.PERF_STRICT === "1") {
      for (const [test, budget] of Object.entries({ warm: 150, cold: 300, sidebar: 200, branch: 250, file: 400, diff: 300 })) {
        const times = samples.filter(s => s.test === test).map(s => s.ready).sort((a, b) => a - b);
        assert.ok(times[Math.ceil(times.length * 0.95) - 1] <= budget, test + " exceeded " + budget + " ms");
      }
    }
  } finally {
    await browser?.close();
    await preview?.close();
    fs.rmSync(home, { force: true, recursive: true });
  }
}
main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
