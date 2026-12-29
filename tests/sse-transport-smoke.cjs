const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium, webkit } = require(
  process.env.PLAYWRIGHT_MODULE || "playwright",
);

(async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "soviff-sse-smoke-"));
  const repo = path.join(dir, "sse-repo");
  await fs.mkdir(repo);
  const git = (...args) =>
    execFileSync("git", ["-C", repo, ...args], { stdio: "pipe" });
  git("init", "-b", "main");
  git("config", "user.name", "Soviff Test");
  git("config", "user.email", "test@example.invalid");
  await fs.writeFile(path.join(repo, "README.md"), "SSE transport fixture\n");
  git("add", "README.md");
  git("commit", "-m", "Initial");

  const binary = path.join(dir, process.platform === "win32" ? "fakeagent.exe" : "fakeagent");
  const scenario = path.join(dir, "scenario.jsonl");
  execFileSync("go", ["build", "-o", binary, "./cmd/fakeagent"], { cwd: "apps/desktop" });
  await fs.writeFile(scenario, [
    { op: "text_delta", text: "Pushed live over SSE." },
    { op: "suggestion", text: "Run the unit tests" },
  ].map((step) => JSON.stringify(step) + "\n").join(""));
  const preview = process.env.REVIEW_URL ? null : await startTempPreview("soviff-sse-");

  const browser = await (
    process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium
  ).launch({ headless: true });

  try {
    const page = await browser.newPage({ locale: "en-US", viewport: { width: 1440, height: 900 } });
    const errors = [];
    const requests = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (req) => {
      const u = new URL(req.url());
      if (u.pathname.startsWith("/api/")) {
        requests.push(`${req.method()} ${u.pathname}${u.search}`);
      }
    });

    const url = process.env.REVIEW_URL || preview.url;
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
            kind: "fake",
            binary,
            scenario,
            model: "fake-pro",
          },
        ],
      },
    });
    await apiPost("settings/set", { patch: { onboarding: { done: true } } });
    const project = await apiPost("project/add", { path: repo });
    const [workspace] = await apiPost("workspaces/list", { projectId: project.id });
    const thread = await apiPost("chat/create", { workspaceId: workspace.id, title: "SSE transport smoke", provider: "mock-sse" });
    await page.goto(url + "/#screen=workspaces&ws=" + workspace.id + "&tab=chat:" + thread.id);
    await page.locator("[data-native-chat-prompt-editor]:not([data-parked] *, .chat-layer[inert] *):visible").waitFor();

    await new Promise((r) => setTimeout(r, 1500));
    const forbidden = requests.filter(
      (r) => r.includes("/api/watch") || r.includes("/api/agent/session"),
    );
    assert.deepEqual(forbidden, [], `Forbidden polling requests detected: ${forbidden.join(", ")}`);

    const sseRequests = requests.filter((r) => r.startsWith("GET /api/events"));
    assert.ok(sseRequests.length >= 1, "Expected SSE /api/events subscription");

    await page.locator("[data-native-chat-prompt-editor]:not([data-parked] *, .chat-layer[inert] *):visible").fill("Verify live SSE push");
    const sendPromise = page.waitForResponse((r) => r.url().endsWith("/api/thread/send"));
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const sent = await (await sendPromise).json();
    const threadId = sent.thread.id;

    await page.getByText("Pushed live over SSE.", { exact: true }).waitFor();

    const suggestion = page.locator(".native-chat-prompt-hint:not([data-parked] *, .chat-layer[inert] *):visible").getByText("Run the unit tests", { exact: true });
    await suggestion.waitFor();
    if (process.env.REVIEW_SCREENSHOTS) {
      await fs.mkdir(process.env.REVIEW_SCREENSHOTS, { recursive: true });
      await page.screenshot({ animations: "disabled", path: path.join(process.env.REVIEW_SCREENSHOTS, "prompt-suggestion.png") });
    }
    const editor = page.locator("[data-native-chat-prompt-editor]:not([data-parked] *, .chat-layer[inert] *):visible");
    await editor.press("Tab");
    await suggestion.waitFor({ state: "hidden" });
    assert.equal((await editor.innerText()).trim(), "Run the unit tests");
    await editor.fill("");

    const answer = page.getByText("Pushed live over SSE.", { exact: true });
    const chatTab = page.locator(".workspace-tab").getByRole("tab", { name: "SSE transport smoke" });
    for (const [name, leave] of [
      ["the answer", () => answer.click()],
      ["the chat tab", async () => { await chatTab.click(); await chatTab.evaluate((el) => el.focus()); }],
      ["nothing", () => page.evaluate(() => document.activeElement.blur())],
    ]) {
      await suggestion.waitFor();
      await leave();
      await page.waitForTimeout(100);
      assert.equal(await editor.evaluate((el) => el === document.activeElement), false, name);
      await page.keyboard.press("Tab");
      await suggestion.waitFor({ state: "hidden" });
      assert.equal((await editor.innerText()).trim(), "Run the unit tests", name);
      assert.ok(await editor.evaluate((el) => el === document.activeElement), name);
      await editor.fill("");
    }
    await suggestion.waitFor();
    await editor.press("Shift+Tab");
    await chatTab.evaluate((el) => el.focus());
    await page.keyboard.press("Tab");
    assert.ok(await suggestion.isVisible(), "Tab from a control focused with the keyboard took the suggestion");
    await editor.focus();

    await page.reload();
    await suggestion.waitFor();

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
    console.log("PASS: SSE chat live push, prompt suggestion, zero polling, and reload catch-up via since verified.");
  } finally {
    await browser.close();
    await preview?.close();
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
