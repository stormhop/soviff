const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium, webkit } = require(
  process.env.PLAYWRIGHT_MODULE || "playwright",
);

(async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "hunklo-sse-smoke-"));
  const repo = path.join(dir, "sse-repo");
  const shotsDir = process.env.REVIEW_SCREENSHOTS || "/private/tmp/hunklo-stage2-shots";
  await fs.mkdir(repo);
  await fs.mkdir(shotsDir, { recursive: true });
  const git = (...args) =>
    execFileSync("git", ["-C", repo, ...args], { stdio: "pipe" });
  git("init", "-b", "main");
  git("config", "user.name", "Hunklo Test");
  git("config", "user.email", "test@example.invalid");
  for (let i = 1; i <= 5; i++) {
    await fs.writeFile(path.join(repo, `file${i}.ts`), `export const n${i} = ${i};\n`);
  }
  git("add", ".");
  git("commit", "-m", "Initial");
  for (let i = 1; i <= 5; i++) {
    await fs.writeFile(
      path.join(repo, `file${i}.ts`),
      `export const n${i} = ${i * 10};\nexport const extra${i} = true;\n`,
    );
  }
  await fs.writeFile(path.join(repo, "untracked.txt"), "one\ntwo\nthree\n");

  const mock = http.createServer(async (req, res) => {
    if (req.method === "GET" && req.url === "/v1/models") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: "sse-model" }] }));
      return;
    }
    for await (const _chunk of req) {
    }
    await new Promise((r) => setTimeout(r, 250));
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        choices: [{ message: { role: "assistant", content: "Pushed live over SSE." } }],
      }),
    );
  });
  await new Promise((resolve) => mock.listen(0, "127.0.0.1", resolve));
  const mockUrl = `http://127.0.0.1:${mock.address().port}/v1`;

  const browser = await (
    process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium
  ).launch({ headless: true });

  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    const requests = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (req) => {
      const u = new URL(req.url());
      if (u.pathname.startsWith("/api/")) {
        requests.push(`${req.method()} ${u.pathname}${u.search}`);
      }
    });

    const url = process.env.REVIEW_URL || "http://127.0.0.1:7421";
    const apiPost = async (op, data) => {
      const r = await page.request.post(`${url}/api/${op}`, { data });
      assert.equal(r.status(), 200, await r.text());
      return r.json();
    };

    await apiPost("agent/configure", {
      agent: {
        providers: [
          {
            id: "mock-sse",
            name: "SSE Mock",
            kind: "openai-compatible",
            baseURL: mockUrl,
            model: "sse-model",
          },
        ],
      },
    });

    await page.goto(url);
    await page.getByLabel("Project folder path").fill(repo);
    await page.getByRole("button", { name: "Open", exact: true }).click();
    await page.locator(".composer").waitFor();
    await page.locator(".session-file").nth(5).waitFor();

    const untrackedRow = page.locator(".session-file").filter({ hasText: "untracked.txt" });
    assert.match(await untrackedRow.innerText(), /\+3/);

    await new Promise((r) => setTimeout(r, 1500));
    const forbidden = requests.filter(
      (r) => r.includes("/api/watch") || r.includes("/api/agent/session"),
    );
    assert.deepEqual(forbidden, [], `Forbidden polling requests detected: ${forbidden.join(", ")}`);

    const diffRequests = requests.filter((r) => r.startsWith("POST /api/diff"));
    assert.ok(
      diffRequests.length <= 2,
      `Expected no N+1 diff requests for 6 files, got ${diffRequests.length}: ${diffRequests.join(", ")}`,
    );

    const sseRequests = requests.filter((r) => r.startsWith("GET /api/events"));
    assert.ok(sseRequests.length >= 1, "Expected SSE /api/events subscription");

    await page.getByRole("button", { name: "Model" }).click();
    await page.locator(".pop").getByRole("button", { name: "sse-model" }).click();
    await page.locator(".composer textarea").fill("Verify live SSE push");
    const sendPromise = page.waitForResponse((r) => r.url().endsWith("/api/thread/send"));
    await page.locator(".composer textarea").press("Enter");
    const sent = await (await sendPromise).json();
    const threadId = sent.thread.id;

    await page.getByText("Pushed live over SSE.", { exact: true }).waitFor();

    await fs.writeFile(path.join(repo, "external-edit.txt"), "hello external\n");
    await page.locator(".session-file").filter({ hasText: "external-edit.txt" }).waitFor();

    await page.screenshot({ path: path.join(shotsDir, "sse-workspace-dark.png") });
    await page.getByRole("button", { name: /Switch to light theme/ }).click();
    await page.screenshot({ path: path.join(shotsDir, "sse-workspace-light.png") });

    const seqBeforeReload = await page.evaluate(() => Number(sessionStorage.getItem("hk-event-seq") || "0"));
    assert.ok(seqBeforeReload > 0, `Expected positive stored event seq, got ${seqBeforeReload}`);

    await page.goto("about:blank");
    const offline = await apiPost("thread/get", {id:threadId});
    await apiPost("thread/rename", { id: threadId, title: "Caught up via since" });
    const replayReqPromise = page.waitForRequest(
      (req) => new URL(req.url()).pathname === "/api/events" && req.method() === "GET",
    );
    await page.goto(url);
    const replay = await replayReqPromise;
    const since = Number(new URL(replay.url()).searchParams.get("since"));
    assert.ok(since >= seqBeforeReload && since <= offline.seq, `Invalid resume cursor ${since} (expected ${seqBeforeReload}–${offline.seq})`);
    await page.locator(".crumb.title").getByText("Caught up via since").waitFor();

    const forbiddenAfter = requests.filter(
      (r) => r.includes("/api/watch") || r.includes("/api/agent/session"),
    );
    assert.deepEqual(forbiddenAfter, []);
    assert.deepEqual(errors, []);
    console.log("PASS: SSE live push, zero polling, single-request numstat, repo.changed push, and reload catch-up via since verified.");
  } finally {
    await browser.close();
    await new Promise((resolve) => mock.close(resolve));
    await fs.rm(dir, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
