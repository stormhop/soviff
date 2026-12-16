const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { execFileSync } = require("node:child_process");
const engines = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

const runs = Number(process.env.PERF_RUNS || 3);
const cycles = Number(process.env.PERF_CYCLES || 20);
const soak = Number(process.env.PERF_SOAK_SECONDS || 0);
const baseline = process.env.PERF_BASELINE === "1";
const strict = process.env.PERF_STRICT === "1";
const samples = [];
function output(test, data) {
  const sample = { test, ...data };
  samples.push(sample);
  console.log(JSON.stringify(sample));
}
function verify() {
  const values = (test, field) =>
    samples.filter((s) => s.test === test).map((s) => s[field]);
  const p95 = (numbers) =>
    numbers.sort((a, b) => a - b)[Math.ceil(numbers.length * 0.95) - 1];
  const workspace = p95(values("workspace", "ready"));
  const welcome = p95(values("welcome", "ready"));
  const files = p95(
    samples.filter((s) => s.key === "fs/list").map((s) => s.ms),
  );
  const memory = samples.filter(
    (s) => s.test === "memory" && (s.step === "rest" || s.step >= 20),
  );
  const drift = Math.round((memory.at(-1).heap - memory[0].heap) * 10) / 10;
  output("summary", { workspace, welcome, files, drift });
  if (baseline) return;
  if (cycles >= 50)
    assert.ok(drift < 12, "Closed chats kept growing after warmup");
  assert.equal(samples.find((s) => s.test === "jump").earlier, 1);
  if (strict) {
    assert.ok(workspace <= 1000, "Workspace p95 exceeded one second");
    assert.ok(welcome <= 500, "Welcome p95 exceeded 500 ms");
    assert.ok(files <= 200, "Directory p95 exceeded 200 ms");
    assert.ok(values("stream", "p95")[0] <= 50, "Typing p95 exceeded 50 ms");
  }
}
const round = Math.round;
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function repo(dir, count, env) {
  fs.mkdirSync(dir);
  const git = (...args) => execFileSync("git", ["-C", dir, ...args], { env });
  git("init", "-qb", "main");
  if (count) {
    for (let i = 0; i < count; i++) {
      const folder = path.join(dir, "src", "p" + Math.floor(i / 100));
      if (i % 100 === 0) fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(
        path.join(folder, i + ".ts"),
        "export const value = 1;\n",
      );
    }
    git("add", ".");
    git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "-qm",
      "Fixture",
    );
    for (let i = 0; i < 10; i++)
      fs.writeFileSync(
        path.join(dir, "src/p0", i + ".ts"),
        "export const value = 2;\n",
      );
  }
  return fs.realpathSync(dir);
}

function seed(db, id, n) {
  execFileSync("sqlite3", [db], {
    input:
      ".bail on\n.timeout 5000\nPRAGMA trusted_schema=ON; BEGIN;\n" +
      "WITH RECURSIVE seq(i) AS (SELECT 0 UNION ALL SELECT i+1 FROM seq WHERE i+1<" +
      n / 10 +
      ") " +
      "INSERT INTO turns(id,thread_id,turn_index,status,started_at,ended_at) SELECT '" +
      id +
      "-t'||i,'" +
      id +
      "',i,'completed','2026-01-01T10:00:00Z','2026-01-01T10:01:00Z' FROM seq;\n" +
      "WITH RECURSIVE seq(i) AS (SELECT 0 UNION ALL SELECT i+1 FROM seq WHERE i+1<" +
      n +
      ") " +
      "INSERT INTO items(id,thread_id,turn_id,seq_order,kind,status,payload_json) SELECT '" +
      id +
      "-'||i,'" +
      id +
      "','" +
      id +
      "-t'||(i/10),i,CASE WHEN i%10=0 THEN 'user_message' ELSE 'assistant_message' END,'completed',json_object('text','Sample '||i||' unique-row '||'" +
      id +
      " " +
      "ABC def ghi jklm. ".repeat(50) +
      "') FROM seq;\nCOMMIT;\n",
  });
}

function captureStream() {
  const ES = window.EventSource;
  window.EventSource = class extends ES {
    constructor(url, options) {
      super(url, options);
      if (String(url).startsWith("/api/events")) window.stream = this;
    }
  };
}

async function streamTest(page, threadId) {
  const result = await page.evaluate(async (threadId) => {
    const itemId = threadId + "-19999";
    const turnId = threadId + "-t1999";
    const send = (type, data) =>
      window.stream.dispatchEvent(
        new MessageEvent(type, {
          data: JSON.stringify({
            type,
            threadId,
            turnId,
            itemId,
            seq: 0,
            time: "",
            data,
          }),
        }),
      );
    const item = {
      id: itemId,
      turnId,
      kind: "assistant_message",
      status: "in_progress",
      payload: { text: "Performance stream " },
    };
    const paint = () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => resolve(performance.now())),
      );
    const input = document.querySelector("[data-native-chat-prompt-editor]");
    input.focus();
    await paint();
    send("item.updated", item);
    await paint();
    const times = [];
    for (let i = 0; i < 60; i++) {
      const before = performance.now();
      for (let j = 0; j < 10; j++) send("item.delta", { delta: "word " });
      document.execCommand("insertText", false, "x");
      times.push(Math.round((await paint()) - before));
    }
    const typed = input.innerText.trim().length;
    send("item.completed", {
      ...item,
      status: "completed",
      payload: { text: "Performance stream " + "word ".repeat(600) },
    });
    times.sort((a, b) => a - b);
    return { median: times[29], p95: times[56], max: times.at(-1), typed };
  }, threadId);
  output("stream", result);
  assert.equal(result.typed, 60);
}

async function startup(browser, url, workspaceId, id, check) {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 940 },
  });
  const errors = [];
  const requests = {};
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => {
    const key = new URL(r.url()).pathname;
    if (key.startsWith("/api/")) requests[key] = (requests[key] || 0) + 1;
  });
  await page.addInitScript(
    ({ workspaceId, id }) => {
      if (id) {
        localStorage.setItem("soviff.focusedWorkspaceId", workspaceId);
        localStorage.setItem("soviff.focusedTabId", "chat:" + id);
      }
      const marks = (window.marks = {});
      function sample() {
        const e = document.querySelector("[data-native-chat-prompt-editor]");
        if (document.body?.innerText.trim())
          marks.text ??= Math.round(performance.now());
        if (
          !id &&
          location.hash.includes("welcome") &&
          document.body?.innerText.length > 100
        )
          marks.ready = Math.round(performance.now());
        if (e?.isContentEditable && e.offsetWidth)
          marks.input ??= Math.round(performance.now());
        if (e && document.activeElement === e)
          marks.ready = Math.round(performance.now());
        if (!marks.ready) requestAnimationFrame(sample);
      }
      requestAnimationFrame(sample);
    },
    { workspaceId, id },
  );
  await page.goto(url);
  await page.waitForFunction(() => window.marks?.ready);
  if (id) {
    await page.keyboard.type("audit");
    await page.waitForFunction(() =>
      document
        .querySelector("[data-native-chat-prompt-editor]")
        ?.innerText.includes("audit"),
    );
    await page.keyboard.press(
      process.platform === "darwin" ? "Meta+a" : "Control+a",
    );
    await page.keyboard.press("Backspace");
  }
  await delay(250);
  const m = await page.evaluate(() => window.marks);
  output(id ? "workspace" : "welcome", { ...m, requests });
  assert.deepEqual(errors, []);
  if (check && !baseline) {
    assert.equal(requests["/api/chat/read"], 1);
    assert.equal(requests["/api/workspaces/list"], 1);
    assert.equal(requests["/api/diff"] || 0, 0);
  }
  await page.close();
}

async function main() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "soviff-perf-home-"));
  const env = {
    HOME: home,
    PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
    LANG: "en_US.UTF-8",
  };
  let preview, browser;
  try {
    preview = await startTempPreview("soviff-perf-", env, { metrics: !!soak });
    const { dir, state, url } = preview;
    async function post(route, body = {}) {
      const r = await fetch(url + "/api/" + route, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const text = await r.text();
      assert.equal(r.status, 200, route + " " + text.slice(0, 200));
      return JSON.parse(text);
    }
    const engine = process.env.REVIEW_BROWSER || "webkit";
    browser = await engines[engine].launch();
    for (let i = 0; i < runs; i++) await startup(browser, url);
    const big = repo(path.join(dir, "large"), 50000, env);
    const project = await post("project/add", { path: big });
    const [ws] = await post("workspaces/list", { projectId: project.id });
    const workspaceId = ws.id;
    const chat = async (title) =>
      (await post("chat/create", { workspaceId, title, provider: "fake" })).id;
    const first = await chat("Start");
    await post("settings/set", {
      patch: { uiLanguage: "en", onboarding: { done: true } },
    });
    const layout = async (id) => {
      const tab = {
        id: "chat:" + id,
        contentType: "agent-session",
        entityId: id,
        worktreeId: workspaceId,
        groupId: "main",
        createdAt: Date.now(),
        label: "Sample",
        sortOrder: 0,
      };
      await post("workspace/layout/set", {
        workspaceId,
        layout: {
          tabs: [tab],
          root: { type: "leaf", groupId: "main" },
          groups: [
            {
              id: "main",
              worktreeId: workspaceId,
              activeTabId: tab.id,
              tabOrder: [tab.id],
            },
          ],
          activeGroupId: "main",
        },
      });
    };
    await layout(first);
    for (let i = 1; i < 30; i++)
      await post("project/add", {
        path: repo(path.join(dir, "small" + i), i === 1 ? 100 : 0, env),
      });
    for (let i = 0; i < runs; i++)
      await startup(browser, url, workspaceId, first, true);
    const folder = path.join(big, "untracked");
    fs.mkdirSync(folder);
    for (let i = 0; i < 10000; i++)
      fs.writeFileSync(
        path.join(folder, i + ".txt"),
        "line of example text\n".repeat(50),
      );
    const q = { repo: big, mode: "working" };
    for (let i = 0; i < 5; i++) {
      fs.writeFileSync(
        path.join(big, "src/p0/0.ts"),
        "export const value = " + (10 + i) + ";\n",
      );
      for (const [key, body] of [
        ["status", q],
        ["status", q],
        ["diff", { ...q, path: "src/p0/0.ts" }],
        ["git/state", q],
        ["fs/list", { workspaceId, dir: "untracked" }],
      ]) {
        const t = performance.now(),
          data = await post(key, body);
        const count =
          data.files?.length ??
          data.lines?.length ??
          data.unstaged?.length ??
          data.length;
        output("api", { key, ms: round(performance.now() - t), count });
        if (key === "status") assert.equal(count, 10010);
        if (key === "fs/list") assert.equal(count, 10000);
        if (key === "diff")
          assert.ok(
            data.lines.some((line) =>
              JSON.stringify(line).includes("= " + (10 + i) + ";"),
            ),
          );
      }
    }
    for (const query of ["value", "missing_word_abc"]) {
      const t = performance.now(),
        data = await post("fs/search", { workspaceId, query });
      output("search", {
        query,
        ms: round(performance.now() - t),
        count: data.matches.length,
      });
      assert.equal(data.matches.length, query === "value" ? 2000 : 0);
    }
    const db = path.join(state, "soviff.db");
    const long = await chat("Long");
    seed(db, long, 20000);
    await layout(long);
    for (let i = 0; i < 5; i++) {
      const t = performance.now(),
        data = await post("chat/read", { id: long });
      const ms = round(performance.now() - t),
        bytes = Buffer.byteLength(JSON.stringify(data));
      output("snapshot", { ms, bytes, count: data.items.length });
      assert.equal(data.items.at(-1).id, long + "-19999");
      if (!baseline) assert.ok(bytes < 1048576);
    }
    const page = await browser.newPage({
      viewport: { width: 1440, height: 940 },
    });
    await page.addInitScript(captureStream);
    let reads = 0;
    let earlier = 0;
    page.on("request", (r) => {
      if (r.url().endsWith("/chat/read")) reads++;
      if (r.url().endsWith("/chat/earlier")) earlier++;
    });
    await page.addInitScript(
      ({ workspaceId, long }) => {
        localStorage.setItem("soviff.focusedWorkspaceId", workspaceId);
        localStorage.setItem("soviff.focusedTabId", "chat:" + long);
      },
      { workspaceId, long },
    );
    await page.goto(url);
    await page.waitForFunction(() =>
      document.body.innerText.includes("Sample 19999 unique-row"),
    );
    const ms = await page.evaluate(() => Math.round(performance.now()));
    await delay(500);
    output("long", { ms, reads });
    if (!baseline) assert.equal(reads, 1);
    const folderRow = page.locator('.rs-explorer-row[data-path="untracked"]');
    await folderRow.waitFor();
    const directoryMs = await folderRow.evaluate(async (row) => {
      const start = performance.now();
      row.click();
      while (performance.now() - start < 10000) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        if (
          document.querySelector('.rs-explorer-row[data-path^="untracked/"]')
            ?.offsetWidth
        ) {
          return Math.round(performance.now() - start);
        }
      }
      throw Error("Directory did not render");
    });
    output("directory", { ms: directoryMs });
    if (strict && !baseline)
      assert.ok(directoryMs <= 200, "Directory paint exceeded 200 ms");
    await folderRow.click();
    await streamTest(page, long);
    await page.locator("[data-native-chat-prompt-editor]").first().focus();
    await page.keyboard.press("Control+f");
    const startedSearch = performance.now();
    await page.getByLabel("Find in chat").fill("Sample 10 unique-row");
    await page.waitForFunction(() =>
      document.body.innerText.includes("Sample 10 unique-row"),
    );
    output("jump", { ms: round(performance.now() - startedSearch), earlier });
    for (const n of [9870, 19990, 4010]) {
      await page.getByLabel("Find in chat").fill("Sample " + n + " unique-row");
      await page.waitForFunction(
        (n) => document.body.innerText.includes("Sample " + n + " unique-row"),
        n,
      );
    }
    await page.keyboard.press("Escape");
    await page.close();
    await browser.close();
    browser = await engines.chromium.launch();
    await layout(first);
    const ids = [];
    for (let i = 0; i < Math.max(20, cycles); i++) {
      const id = await chat("History " + i);
      seed(db, id, 1000);
      ids.push(id);
    }
    const p = await browser.newPage({ viewport: { width: 1440, height: 940 } });
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    const route = (id) => "#screen=workspaces&ws=" + ws.id + "&tab=chat:" + id;
    const cd = await p.context().newCDPSession(p);
    let chatReads = 0;
    p.on("request", (r) => {
      if (r.url().endsWith("/chat/read")) chatReads++;
    });
    if (soak) await p.addInitScript(captureStream);
    await p.goto(url + "/" + route(first));
    await p.waitForSelector("[data-native-chat-prompt-editor]");
    async function sample(step) {
      await delay(500);
      await cd.send("HeapProfiler.collectGarbage");
      const { usedSize } = await cd.send("Runtime.getHeapUsage");
      const rss = Number(
        execFileSync("ps", ["-o", "rss=", "-p", String(preview.process.pid)], {
          encoding: "utf8",
        }),
      );
      const runtime = soak
        ? await (await fetch(url + "/debug/runtime")).json()
        : {};
      if (soak) {
        runtime.goHeap = round(runtime.goHeap / 104857.6) / 10;
        runtime.workers = p.workers().length;
        runtime.elapsed = round((Date.now() - start) / 1000);
        runtime.listeners = (
          await cd.send("Memory.getDOMCounters")
        ).jsEventListeners;
        if (process.platform === "darwin")
          runtime.fd = execFileSync(
            "/usr/sbin/lsof",
            ["-nP", "-a", "-p", String(preview.process.pid), "-Ff"],
            { encoding: "utf8" },
          )
            .split("\n")
            .filter((line) => /^f[0-9]/.test(line)).length;
      }
      output("memory", {
        step,
        ...runtime,
        heap: round(usedSize / 104857.6) / 10,
        rss: round(rss / 102.4) / 10,
        dom: await p.locator("*").count(),
        tabs: await p.locator("[data-tab-id]").count(),
        errors: errors.length,
      });
    }
    const start = Date.now();
    await sample(0);
    let i = 0;
    while (i < cycles || Date.now() - start < soak * 1000) {
      const id = ids[i % ids.length];
      await p.evaluate((hash) => (location.hash = hash), route(id));
      const tab = p.locator('[data-tab-id="chat:' + id + '"]');
      await tab.waitFor();
      await p.waitForFunction(
        (id) =>
          document
            .querySelector('[data-chat-thread="' + id + '"]')
            ?.innerText.includes("Sample 999 unique-row"),
        id,
      );
      await tab.locator(".tab-close").click({ force: true });
      await tab.waitFor({ state: "detached" });
      await p
        .locator(
          '[data-chat-thread="' +
            first +
            '"] [data-native-chat-prompt-editor]:visible',
        )
        .waitFor();
      i++;
      if (soak && i % 25 === 0) {
        await delay(700);
        const prev = chatReads;
        await p.evaluate(() => {
          window.oldStream = window.stream;
          window.stream.onerror(new Event("error"));
        });
        await p.waitForFunction(
          () =>
            window.oldStream !== window.stream &&
            window.stream.readyState === 1,
        );
        await delay(450);
        output("reconnect", { step: i, reads: chatReads - prev });
        if (!baseline) assert.ok(chatReads - prev <= 2);
      }
      if (i % 5 === 0) await sample(i);
      if (soak && i >= cycles) await delay(4000);
    }
    await delay(3500);
    await sample("rest");
    assert.deepEqual(errors, []);
    verify();
  } finally {
    await browser?.close();
    await preview?.close();
    fs.rmSync(home, { force: true, recursive: true });
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
