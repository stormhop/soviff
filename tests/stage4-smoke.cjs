const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawn } = require("node:child_process");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");

async function waitForServer(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Server did not start at ${url}`);
}

async function stopPreview(proc, signal = "SIGTERM") {
  if (!proc || proc.exitCode !== null || proc.signalCode) return;
  proc.kill(signal);
  await new Promise((resolve) => proc.once("exit", resolve));
}

(async () => {
  const root = process.cwd();
  const desktop = path.join(root, "apps", "desktop");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "soviff-stage4-"));
  const repo = path.join(dir, "repo");
  const state = path.join(dir, "state");
  const previewBin = path.join(dir, "preview");
  const fakeBin = path.join(dir, "fakeagent");
  const port = 20500 + Math.floor(Math.random() * 8000);
  const address = `127.0.0.1:${port}`;
  const url = `http://${address}`;
  let preview;
  let browser;
  try {
    await Promise.all([repo, state].map((item) => fs.mkdir(item, { recursive: true })));
    execFileSync("go", ["build", "-o", previewBin, "./cmd/preview"], { cwd: desktop, stdio: "inherit" });
    execFileSync("go", ["build", "-o", fakeBin, "./cmd/fakeagent"], { cwd: desktop, stdio: "inherit" });
    const git = (...args) => execFileSync("git", ["-C", repo, ...args], { stdio: "pipe" });
    git("init", "-b", "main");
    git("config", "user.name", "Soviff Test");
    git("config", "user.email", "test@example.invalid");
    await fs.writeFile(path.join(repo, "README.md"), "# Stage 4\n");
    git("add", ".");
    git("commit", "-m", "Initial");

    const queueScenario = path.join(dir, "queue.jsonl");
    await fs.writeFile(queueScenario, [
      { op: "text_delta", text: "First turn running." },
      { op: "wait_interrupt", ms: 1400 },
      { op: "turn_separator" },
      { op: "text_delta", text: "Queued turn completed." },
      { op: "turn_separator" },
      { op: "text_delta", text: "Third turn completed." },
    ].map((step) => JSON.stringify(step)).join("\n") + "\n");

    const crashScenario = path.join(dir, "crash.jsonl");
    await fs.writeFile(crashScenario, [
      { op: "text_delta", text: "Crash run active." },
      { op: "wait_interrupt", ms: 30000 },
    ].map((step) => JSON.stringify(step)).join("\n") + "\n");

    const startPreview = () => spawn(previewBin, ["-listen", address, "-state", state], { cwd: desktop, stdio: "pipe" });
    preview = startPreview();
    browser = await (process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium).launch({ headless: true });
    const page = await browser.newPage({ locale: "en-US", viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await waitForServer(url);

    const post = async (route, body) => {
      const response = await page.request.post(`${url}/api/${route}`, { data: body });
      assert.equal(response.status(), 200, await response.text());
      return response.json();
    };
    const getThread = (id) => post("thread/get", { id });
    const waitFor = async (fn, message, timeoutMs = 15000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const value = await fn();
        if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error(message);
    };

    await post("agent/configure", {
      agent: { providers: [{ id: "fake", kind: "fake", name: "Fake agent", binary: fakeBin, scenario: queueScenario, model: "fake-pro" }] },
    });
    await post("settings/set", { patch: { onboarding: { done: true }, provider: "fake", mode: "auto" } });
    const project = await post("project/add", { path: repo });
    const [workspace] = await post("workspaces/list", { projectId: project.id });
    const queuedChat = await post("chat/create", { workspaceId: workspace.id, title: "Queue auto-drain", provider: "fake" });
    await page.goto(url + "/#screen=workspaces&ws=" + workspace.id + "&tab=chat:" + queuedChat.id);
    await page.locator("[data-native-chat-prompt-editor]:not([data-parked] *, .chat-layer[inert] *):visible").waitFor();

    const first = await post("thread/send", {
      repo,
      id: queuedChat.id,
      provider: "fake",
      prompt: "Start queued work",
      settings: { mode: "auto", maxTurns: 1, pauseOnLimit: true },
    });
    const threadId = first.thread.id;
    await page.getByText("First turn running.").waitFor();
    const queued = await post("thread/send", {
      repo,
      id: threadId,
      provider: "fake",
      prompt: "Run the queued step",
      settings: { mode: "auto", maxTurns: 1, pauseOnLimit: true },
    });
    assert.equal(queued.queue.length, 1);
    await page.getByRole("list", { name: "Queued messages" }).getByText("Run the queued step", { exact: true }).waitFor();
    await page.getByText("Queued turn completed.").waitFor();
    await waitFor(async () => (await getThread(threadId)).thread.status === "completed", "Queued turn did not finish");
    await page.locator("[data-native-chat-prompt-editor]:not([data-parked] *, .chat-layer[inert] *):visible").fill("Run a third turn");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await page.getByText("Third turn completed.").waitFor();
    await waitFor(async () => {
      const snap = await getThread(threadId);
      return snap.turns.length === 3 && snap.thread.status === "completed";
    }, "Thread did not complete beyond the former limit");

    await post("agent/configure", {
      agent: { providers: [{ id: "fake", kind: "fake", name: "Fake agent", binary: fakeBin, scenario: crashScenario, model: "fake-pro" }] },
    });
    const crashChat = await post("chat/create", { workspaceId: workspace.id, title: "Crash recovery", provider: "fake" });
    await page.goto(url + "/#screen=workspaces&ws=" + workspace.id + "&tab=chat:" + crashChat.id);
    await page.locator("[data-native-chat-prompt-editor]:not([data-parked] *, .chat-layer[inert] *):visible").fill("Crash recovery run");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await page.getByText("Crash run active.").waitFor();
    const threads = await post("threads/list", { repo });
    const active = threads.threads.find((thread) => thread.status === "running");
    assert.ok(active, "No active thread was persisted before the crash");

    await stopPreview(preview, "SIGKILL");
    preview = startPreview();
    await waitForServer(url);
    const recovered = await waitFor(async () => {
      const snap = await getThread(active.id);
      return snap.thread.status === "stopped" && snap.turns.some((turn) => turn.status === "stopped") ? snap : null;
    }, "Active turn was not marked stopped after restart");
    assert.equal(recovered.queue.length, 0);
    await page.goto(url + "/#screen=workspaces&ws=" + workspace.id + "&tab=chat:" + active.id);
    await page.getByText("Crash run active.").waitFor();
    await page.locator(".run-strip").waitFor({ state: "hidden" });
    assert.deepEqual(errors, [], `Unexpected page errors: ${errors.join("; ")}`);
    console.log("PASS stage4-smoke: queue auto-drain, legacy limits ignored and active-turn recovery");
  } finally {
    if (browser) await browser.close();
    await stopPreview(preview);
    await fs.rm(dir, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
