const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs/promises");
const path = require("node:path");
const engines = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

const turns = 9;
const steps = 330;

function history(id) {
  const quote = (value) => "'" + JSON.stringify(value).replaceAll("'", "''") + "'";
  const rows = [];
  let order = 0;
  const add = (turn, kind, payload) => rows.push(
    `INSERT INTO items(id,thread_id,turn_id,seq_order,kind,status,payload_json) VALUES('${id}-${order}','${id}','${id}-t${turn}',${order++},'${kind}','completed',${quote(payload)});`,
  );
  for (let turn = 0; turn < turns; turn++) {
    rows.push(`INSERT INTO turns(id,thread_id,turn_index,status,started_at,ended_at) VALUES('${id}-t${turn}','${id}',${turn},'completed','2026-01-01T10:00:00Z','2026-01-01T10:20:00Z');`);
    add(turn, "user_message", { text: `Question ${turn}` });
    for (let step = 0; step < steps; step++) {
      if (step % 10 === 0) add(turn, "assistant_message", { text: `Progress note ${turn}-${step}`, phase: "commentary" });
      else if (step % 7 === 0) add(turn, "reasoning", { text: "Thinking about the next step" });
      else add(turn, "command", { command: `echo ${step}`, output: "line\n".repeat(10), exitCode: 0 });
    }
    add(turn, "assistant_message", {
      text: Array.from({ length: 24 }, (_, i) => `Line ${turn}-${i} of the answer. ${"A few more words to wrap. ".repeat(i % 5)}`).join("\n\n"),
    });
  }
  return `.bail on\n.timeout 5000\nPRAGMA trusted_schema=ON; BEGIN;\n${rows.join("\n")}\nCOMMIT;\n`;
}

async function smoke() {
  const preview = await startTempPreview("soviff-history-scroll-");
  let browser;
  try {
    const repo = path.join(preview.dir, "repo");
    await fs.mkdir(repo);
    execFileSync("git", ["-C", repo, "init", "-q"]);
    const post = async (route, data = {}) => {
      const response = await fetch(preview.url + "/api/" + route, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      if (!response.ok) throw new Error(route + " " + await response.text());
      return response.json();
    };
    await post("settings/set", { patch: { uiLanguage: "en", onboarding: { done: true } } });
    const project = await post("project/add", { path: repo });
    const [ws] = await post("workspaces/list", { projectId: project.id });
    const { id } = await post("chat/create", { workspaceId: ws.id, title: "Long", provider: "fake" });
    execFileSync("sqlite3", [path.join(preview.state, "soviff.db")], { input: history(id) });
    browser = await engines[process.env.REVIEW_BROWSER || "webkit"].launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 820 } });
    page.setDefaultTimeout(10000);
    await page.route("**/api/chat/{page,earlier}", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 150));
      await route.continue().catch(() => undefined);
    });
    await page.goto(preview.url + "/#screen=workspaces&ws=" + ws.id + "&tab=chat:" + id);
    const chat = page.locator(`[data-chat-thread="${id}"]`);
    await chat.getByText(`Line ${turns - 1}-23 of the answer.`).waitFor();
    await page.waitForTimeout(500);
    await page.evaluate((id) => {
      const view = document.querySelector(`[data-chat-thread="${id}"] [data-native-chat-scroll]`);
      window.report = { jumps: [], placeholders: 0, blank: 0, seen: [] };
      let last = new Map();
      const tick = () => {
        const bounds = view.getBoundingClientRect();
        const now = new Map();
        for (const node of view.querySelectorAll("p")) {
          const name = node.textContent.match(/^Line \d+-\d+/)?.[0];
          if (!name) continue;
          const top = node.getBoundingClientRect().top - bounds.top;
          if (top > 0 && top < bounds.height) now.set(name, top);
        }
        const moves = [...now].filter(([name]) => last.has(name)).map(([name, top]) => [name, Math.round(top - last.get(name))]);
        const wrong = moves.find(([, move]) => move < -8 || move > 420);
        if (wrong) window.report.jumps.push(wrong);
        window.report.placeholders = Math.max(window.report.placeholders,
          [...view.querySelectorAll("[data-native-chat-preview]")].filter((node) => {
            const box = node.getBoundingClientRect();
            return box.height && box.bottom > bounds.top && box.top < bounds.bottom;
          }).length);
        const drawn = [...view.querySelectorAll("[data-index]")].some((node) => {
          const box = node.getBoundingClientRect();
          return box.height > 4 && box.bottom > bounds.top + 20 && box.top < bounds.bottom - 20;
        });
        if (!drawn) window.report.blank++;
        for (const name of now.keys()) {
          const turn = name.match(/\d+/)[0];
          if (!window.report.seen.includes(turn)) window.report.seen.push(turn);
        }
        last = now;
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }, id);
    const box = await chat.locator("[data-native-chat-scroll]").boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    for (let i = 0; i < 260; i++) {
      await page.mouse.wheel(0, -90);
      await page.waitForTimeout(12);
      if (i % 60 === 59) await page.waitForTimeout(400);
      if (await chat.evaluate((node) => node.querySelector("[data-native-chat-scroll]").scrollTop === 0 && node.innerText.includes("Question 0"))) break;
    }
    const report = await page.evaluate(() => window.report);
    for (let round = 0; round < 3; round++) {
      await page.evaluate(() => { window.report.blank = 0; });
      for (let i = 0; i < 60; i++) {
        await page.mouse.wheel(0, 500);
        await page.waitForTimeout(12);
      }
      await page.waitForTimeout(600);
      const bottom = await page.evaluate(() => window.report.blank);
      assert.ok(bottom <= 3, bottom + " blank frames after returning to the end");
      await chat.getByText(`Line ${turns - 1}-23 of the answer.`).waitFor();
      for (let i = 0; i < 60; i++) {
        await page.mouse.wheel(0, -500);
        await page.waitForTimeout(12);
      }
      await page.waitForTimeout(400);
    }
    if (process.env.SMOKE_SHOTS) await page.screenshot({ path: process.env.SMOKE_SHOTS + "/history-scroll.png" });
    console.log(JSON.stringify({ ...report, jumps: report.jumps.slice(0, 8), total: report.jumps.length }));
    assert.deepEqual(report.seen, Array.from({ length: turns }, (_, i) => String(turns - 1 - i)), "Turns were skipped");
    assert.equal(report.jumps.length, 0, "The history jumps while scrolling up");
    assert.ok(report.blank <= 1, report.blank + " blank frames");
    assert.ok(report.placeholders <= 1, report.placeholders + " loading rows on screen");
    console.log("Chat history scroll smoke passed");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch((error) => { console.error(error); process.exitCode = 1; });
