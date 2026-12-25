const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs/promises");
const path = require("node:path");
const engines = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-chat-switch-");
  let browser;
  try {
    const repo = path.join(preview.dir, "repo");
    await fs.mkdir(repo);
    execFileSync("git", ["-C", repo, "init", "-q"]);
    const post = async (endpoint, data) => {
      const response = await fetch(preview.url + "/api/" + endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      if (!response.ok) throw new Error(await response.text());
      return response.json();
    };
    const project = await post("project/add", { path: repo });
    const [ws] = await post("workspaces/list", { projectId: project.id });
    const text = "- [ ] First task\n- [x] Second task with a longer description that wraps in a narrow pane\n  - [ ] Nested task\n\n" +
      "A paragraph of the reply. ".repeat(60);
    const tabs = [];
    for (let i = 0; i < 4; i++) {
      const { id } = await post("chat/create", { workspaceId: ws.id, title: "Chat " + i, provider: "fake" });
      execFileSync("sqlite3", [path.join(preview.state, "soviff.db")], {
        input: `.timeout 5000
          PRAGMA trusted_schema=ON;
          INSERT INTO turns(id,thread_id,turn_index,status,started_at) VALUES('turn-${i}','${id}',1,'completed','2026-01-01T10:00:00Z');
          INSERT INTO items(id,thread_id,turn_id,seq_order,kind,status,payload_json)
          VALUES('answer-${i}','${id}','turn-${i}',1,'assistant_message','completed','${JSON.stringify({ text })}');
        `,
      });
      const tab = { id: "chat:" + id, entityId: id, label: "Chat " + i, contentType: "agent-session", worktreeId: ws.id, groupId: "main", sortOrder: 0, createdAt: Date.now() };
      tabs.push(tab);
    }
    await post("workspace/layout/set", {
      workspaceId: ws.id,
      layout: {
        tabs,
        root: { type: "leaf", groupId: "main" },
        groups: [{ id: "main", worktreeId: ws.id, activeTabId: tabs[0].id, tabOrder: tabs.map(tab => tab.id) }],
        activeGroupId: "main",
      },
    });

    browser = await engines[process.env.REVIEW_BROWSER || "webkit"].launch();
    const page = await browser.newPage({ viewport: { width: 1720, height: 900 } });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(preview.url + "/#screen=workspaces&ws=" + ws.id + "&tab=" + tabs[0].id);
    const tab = i => page.locator(`[data-tab-id="${tabs[i].id}"] [role=tab]`);
    const chat = i => page.locator(`[data-chat-thread="${tabs[i].entityId}"]`);
    const settled = i => page.waitForFunction(id => {
      const chat = document.querySelector(`[data-chat-thread="${id}"]`);
      const layer = chat?.closest(".chat-layer");
      return layer && !layer.inert && !layer.dataset.parked && chat.contains(document.activeElement) &&
        document.activeElement.matches("[data-native-chat-prompt-editor]") &&
        [...document.querySelectorAll(".chat-layer")].every(other => other === layer || other.inert || other.style.display === "none");
    }, tabs[i].entityId);
    const shown = async i => {
      const [box, pane] = await Promise.all([chat(i).boundingBox(), page.locator(".workspace-pane-body").boundingBox()]);
      assert.deepEqual([box.x, box.width, box.height], [pane.x, pane.width, pane.height]);
    };
    await chat(0).locator("[data-slot=checkbox]").first().waitFor();
    await settled(0);
    await page.keyboard.type("Draft of the first chat");

    await tab(1).click();
    await settled(1);
    await shown(1);
    await page.keyboard.type("Second");
    assert.equal(await chat(0).locator("[data-native-chat-prompt-editor]").textContent(), "Draft of the first chat");
    assert.equal(await chat(1).locator("[data-native-chat-prompt-editor]").textContent(), "Second");
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press("Tab");
      assert.ok(await page.evaluate(() => !document.activeElement.closest("[data-parked]")));
    }

    const width = () => chat(0).evaluate(node => node.offsetWidth);
    const before = await width();
    await page.setViewportSize({ width: 1500, height: 800 });
    await shown(1);
    assert.equal(await width(), before);
    await tab(0).click();
    await page.waitForFunction(id => !document.querySelector(`[data-chat-thread="${id}"]`).closest("[data-parked]"), tabs[0].entityId);
    await shown(0);
    assert.notEqual(await width(), before);

    await tab(2).hover();
    await page.waitForFunction(id => document.querySelector(`[data-chat-thread="${id}"] [data-slot=checkbox]`)?.closest("[data-parked]"), tabs[2].entityId);
    for (const i of [2, 1, 3, 0, 2]) await tab(i).click();
    await settled(2);
    await shown(2);
    assert.ok(await page.locator("[data-chat-thread]").count() <= 4);
    assert.deepEqual(errors, []);
    console.log("Chat switch smoke passed");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch(error => { console.error(error); process.exitCode = 1; });
