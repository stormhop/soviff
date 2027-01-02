const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs/promises");
const path = require("node:path");
const engines = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-chat-panes-");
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
    const groups = [];
    for (let i = 0; i < 6; i++) {
      const { id } = await post("chat/create", { workspaceId: ws.id, title: "Chat " + i, provider: "fake" });
      execFileSync("sqlite3", [path.join(preview.state, "soviff.db")], {
        input: `.timeout 5000
          PRAGMA trusted_schema=ON;
          INSERT INTO turns(id,thread_id,turn_index,status,started_at) VALUES('turn-${i}','${id}',1,'completed','2026-01-01T10:00:00Z');
          INSERT INTO items(id,thread_id,turn_id,seq_order,kind,status,payload_json)
          VALUES('answer-${i}','${id}','turn-${i}',1,'assistant_message','completed','${JSON.stringify({ text })}');
        `,
      });
      const tab = { id: "chat:" + id, entityId: id, label: "Chat " + i, contentType: "agent-session", worktreeId: ws.id, groupId: "g" + i, sortOrder: 0, createdAt: Date.now() };
      tabs.push(tab);
      groups.push({ id: "g" + i, worktreeId: ws.id, activeTabId: tab.id, tabOrder: [tab.id] });
    }
    const root = [0, 1, 2, 3, 4].reduceRight((second, i) => ({
      type: "split", direction: "horizontal", ratio: 1 / (6 - i), first: { type: "leaf", groupId: "g" + i }, second,
    }), { type: "leaf", groupId: "g5" });
    await post("workspace/layout/set", { workspaceId: ws.id, layout: { tabs, root, groups, activeGroupId: "g0" } });

    browser = await engines[process.env.REVIEW_BROWSER || "webkit"].launch();
    const page = await browser.newPage({ viewport: { width: 1720, height: 900 } });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(preview.url + "/#screen=workspaces&ws=" + ws.id + "&tab=" + tabs[0].id);
    await page.waitForFunction(() => document.querySelectorAll("[data-native-chat-scroll] [data-slot=checkbox]").length === 18);
    const paneBounds = await page.locator("[data-tab-pane]").evaluateAll(items => items.map(el => {
      const box = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return { x: box.x, right: box.right, radius: style.borderRadius, overflow: style.overflow, shadow: style.boxShadow !== "none" };
    }));
    assert.equal(paneBounds.length, 6);
    assert.ok(paneBounds.every(pane => pane.radius === "12px" && pane.overflow === "hidden" && pane.shadow));
    assert.ok(paneBounds.slice(1).every((pane, i) => pane.x - paneBounds[i].right === 8), JSON.stringify(paneBounds));
    const dividers = await page.locator(".workspace-divider").evaluateAll(items => items.map(el => {
      const box = el.getBoundingClientRect();
      return el.getAttribute("aria-orientation") === "vertical" ? box.width : box.height;
    }));
    assert.equal(dividers.length, 5);
    assert.ok(dividers.every(size => size === 8), JSON.stringify(dividers));

    if (process.env.REVIEW_SCREENSHOTS) await page.screenshot({
      path: path.join(process.env.REVIEW_SCREENSHOTS, "six-panes.png"), animations: "disabled",
    });
    const offsets = await page.locator("[data-native-chat-scroll] li.task-list-item").evaluateAll(items => items.map(item => {
      const box = item.querySelector("[data-slot=checkbox]").getBoundingClientRect();
      const walker = document.createTreeWalker(item, NodeFilter.SHOW_TEXT, node =>
        node.textContent.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP);
      const range = document.createRange();
      const node = walker.nextNode();
      const start = node.textContent.search(/\S/);
      range.setStart(node, start);
      range.setEnd(node, start + 1);
      const letter = range.getBoundingClientRect();
      return { x: letter.left - box.right, y: letter.top + letter.height / 2 - box.top - box.height / 2 };
    }));
    for (const { x, y } of offsets) assert.ok(x > 0 && x < 16 && Math.abs(y) < 4, JSON.stringify(offsets));

    const containers = await page.locator("[data-native-chat-scroll]").evaluateAll(nodes => nodes.flatMap(node => {
      const root = node.closest("[data-native-chat-root]");
      const found = [];
      for (let el = node; el; el = el === root ? null : el.parentElement) found.push(getComputedStyle(el).containerType);
      return found;
    }));
    assert.ok(containers.every(type => type === "normal"), containers.join());

    const pane = page.locator("[data-native-chat-scroll]").first();
    const divider = await page.locator(".workspace-divider").first().boundingBox();
    assert.equal(divider.width, 8);
    const headers = await page.locator(".workspace-tab-bar[data-top]").evaluateAll(items => items.map(el => el.getBoundingClientRect().height));
    assert.deepEqual(headers, Array(6).fill(44));
    const x = divider.x + divider.width / 2;
    await page.mouse.move(x, 400);
    await page.mouse.down();
    await page.mouse.move(x + 240, 400, { steps: 8 });
    await page.waitForFunction(() => document.querySelector("[data-native-chat-scroll]").dataset.narrow === "");
    await page.mouse.move(x - 90, 400, { steps: 8 });
    await page.waitForFunction(() => document.querySelector("[data-native-chat-scroll]").dataset.narrow.startsWith("380 260"));
    await page.mouse.up();
    const overflow = await page.locator("[data-composer-field]").evaluateAll(fields => fields.map(field => field.scrollWidth - field.clientWidth));
    assert.ok(overflow.every(value => value <= 1), overflow.join());
    assert.ok(await pane.isVisible());
    assert.deepEqual(errors, []);
    console.log("Chat panes smoke passed");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch(error => { console.error(error); process.exitCode = 1; });
