const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs/promises");
const path = require("node:path");
const engines = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-split-resize-");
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
    const text = "The first run was stopped by the guard against a second process. I added an observer to a temporary folder that keeps the intervals between frames, including view changes.";
    const tabs = [];
    const groups = [];
    for (let i = 0; i < 4; i++) {
      const { id } = await post("chat/create", { workspaceId: ws.id, title: "Chat " + i, provider: "fake" });
      const items = Array.from({ length: 24 }, (_, k) => {
        const command = k % 3 === 2;
        const payload = JSON.stringify(command ? { command: "ls", exitCode: 0 } : { text });
        return `INSERT INTO items(id,thread_id,turn_id,seq_order,kind,status,payload_json)
          VALUES('item-${i}-${k}','${id}','turn-${i}',${k + 1},'${command ? "command" : "assistant_message"}','completed','${payload}');`;
      });
      execFileSync("sqlite3", [path.join(preview.state, "soviff.db")], {
        input: `.timeout 5000
          PRAGMA trusted_schema=ON;
          INSERT INTO turns(id,thread_id,turn_index,status,started_at) VALUES('turn-${i}','${id}',1,'running',strftime('%Y-%m-%dT%H:%M:%SZ','now'));
          UPDATE threads SET status='running' WHERE id='${id}';
          ${items.join("\n")}`,
      });
      const tab = { id: "chat:" + id, entityId: id, label: "Chat " + i, contentType: "agent-session", worktreeId: ws.id, groupId: "g" + i, sortOrder: 0, createdAt: Date.now() };
      tabs.push(tab);
      groups.push({ id: "g" + i, worktreeId: ws.id, activeTabId: tab.id, tabOrder: [tab.id] });
    }
    const pair = (first, second) => ({ type: "split", direction: "horizontal", ratio: 0.5, first, second });
    const leaf = (groupId) => ({ type: "leaf", groupId });
    const root = pair(pair(leaf("g0"), leaf("g1")), pair(leaf("g2"), leaf("g3")));
    await post("workspace/layout/set", { workspaceId: ws.id, layout: { tabs, root, groups, activeGroupId: "g0" } });

    browser = await engines[process.env.REVIEW_BROWSER || "webkit"].launch();
    const page = await browser.newPage({ viewport: { width: 1720, height: 900 } });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(preview.url + "/#screen=workspaces&ws=" + ws.id + "&tab=" + tabs[0].id);
    await page.waitForFunction(() => {
      const panes = [...document.querySelectorAll("[data-native-chat-scroll]")];
      return panes.length === 4 && panes.every(pane => pane.scrollTop > 0 && pane.scrollHeight - pane.clientHeight - pane.scrollTop <= 1);
    });
    await page.waitForTimeout(500);

    const measure = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => setTimeout(() => {
      resolve([...document.querySelectorAll("[data-native-chat-scroll]")].slice(0, 2).map(pane => {
        const top = pane.getBoundingClientRect().top;
        const rows = [...pane.querySelectorAll("[data-index]")];
        return {
          width: pane.clientWidth,
          end: Math.round(pane.scrollHeight - pane.clientHeight - pane.scrollTop),
          rows: rows.slice(-6).map(row => Math.round(row.getBoundingClientRect().top - top)).join(),
        };
      }));
    }))));
    const before = await measure();
    const divider = await page.locator(".workspace-divider").first().boundingBox();
    const y = 400;
    const x = divider.x + divider.width / 2;
    assert.equal(divider.width, 8);
    await page.mouse.move(x, y);
    await page.waitForFunction(() => {
      const style = getComputedStyle(document.querySelector(".workspace-divider"), "::before");
      return style.width === "2px" && style.height === "36px" && Number(style.opacity) > 0;
    });
    await page.mouse.down();
    const widths = new Set();
    for (const delta of [4, 9, 14, 18, 12, 5, -3, -8, -13, -18, -11, -6, 3, 10, 16]) {
      await page.mouse.move(x + delta, y);
      const now = await measure();
      widths.add(now[0].width);
      now.forEach((pane, i) => {
        assert.equal(pane.rows, before[i].rows, `Pane ${i} text moved at ${delta}px`);
        assert.ok(pane.end <= 1, `Pane ${i} left the end by ${pane.end}px`);
      });
    }
    assert.ok(widths.size > 8, "The panes follow the pointer");
    await page.mouse.move(x - 90, y, { steps: 6 });
    const far = await measure();
    assert.notEqual(far[0].rows, before[0].rows);
    assert.ok(far.every(pane => pane.end <= 1), JSON.stringify(far));
    await page.mouse.up();
    await page.waitForTimeout(250);
    const after = await measure();
    assert.ok(after.every(pane => pane.end <= 1), JSON.stringify(after));
    const overflow = await page.locator("[data-native-chat-transcript-column]").evaluateAll(columns =>
      columns.map(column => column.getBoundingClientRect().right - column.closest("[data-native-chat-scroll]").getBoundingClientRect().right));
    assert.ok(overflow.every(value => value <= 0), overflow.join());
    assert.deepEqual(errors, []);
    console.log("Split resize chat smoke passed");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch(error => { console.error(error); process.exitCode = 1; });
