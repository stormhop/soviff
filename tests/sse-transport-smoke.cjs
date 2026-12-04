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
  await fs.mkdir(repo);
  const git = (...args) =>
    execFileSync("git", ["-C", repo, ...args], { stdio: "pipe" });
  git("init", "-b", "main");
  git("config", "user.name", "Hunklo Test");
  git("config", "user.email", "test@example.invalid");
  await fs.writeFile(path.join(repo, "README.md"), "SSE transport fixture\n");
  git("add", "README.md");
  git("commit", "-m", "Initial");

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
    await apiPost("settings/set", { patch: { onboarding: { done: true } } });
    const project = await apiPost("project/add", { path: repo });
    const [workspace] = await apiPost("workspaces/list", { projectId: project.id });
    const thread = await apiPost("chat/create", { workspaceId: workspace.id, title: "SSE transport smoke", provider: "mock-sse" });
    await page.goto(url + "/#screen=workspaces&ws=" + workspace.id + "&tab=chat:" + thread.id);
    await page.locator("[data-native-chat-prompt-editor]:visible").waitFor();

    await new Promise((r) => setTimeout(r, 1500));
    const forbidden = requests.filter(
      (r) => r.includes("/api/watch") || r.includes("/api/agent/session"),
    );
    assert.deepEqual(forbidden, [], `Forbidden polling requests detected: ${forbidden.join(", ")}`);

    const sseRequests = requests.filter((r) => r.startsWith("GET /api/events"));
    assert.ok(sseRequests.length >= 1, "Expected SSE /api/events subscription");

    await page.locator("[data-native-chat-prompt-editor]:visible").fill("Verify live SSE push");
    const sendPromise = page.waitForResponse((r) => r.url().endsWith("/api/thread/send"));
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const sent = await (await sendPromise).json();
    const threadId = sent.thread.id;

    await page.getByText("Pushed live over SSE.", { exact: true }).waitFor();

    const seqBeforeReload = await page.evaluate(() => Number(sessionStorage.getItem("hk-event-seq") || "0"));
    assert.ok(seqBeforeReload > 0, `Expected positive stored event seq, got ${seqBeforeReload}`);

    await page.goto("about:blank");
    const offline = await apiPost("thread/get", {id:threadId});
    await apiPost("thread/rename", { id: threadId, title: "Caught up via since" });
    const replayReqPromise = page.waitForRequest(
      (req) => new URL(req.url()).pathname === "/api/events" && req.method() === "GET",
    );
    await page.goto(url + "/#screen=workspaces&ws=" + workspace.id + "&tab=chat:" + threadId);
    const replay = await replayReqPromise;
    const since = Number(new URL(replay.url()).searchParams.get("since"));
    assert.ok(since >= seqBeforeReload && since <= offline.seq, `Invalid resume cursor ${since} (expected ${seqBeforeReload}–${offline.seq})`);
    await page.getByRole("tab", { name: "Caught up via since", exact: true }).waitFor();
    await page.getByText("Pushed live over SSE.", { exact: true }).waitFor();

    const forbiddenAfter = requests.filter(
      (r) => r.includes("/api/watch") || r.includes("/api/agent/session"),
    );
    assert.deepEqual(forbiddenAfter, []);
    assert.deepEqual(errors, []);
    console.log("PASS: SSE chat live push, zero polling, and reload catch-up via since verified.");
  } finally {
    await browser.close();
    await new Promise((resolve) => mock.close(resolve));
    await fs.rm(dir, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
