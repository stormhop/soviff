const { openChat } = require("./lib/workspace-smoke.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const { buildFixture } = require("./lib/temp-preview.cjs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawn } = require("node:child_process");
const { chromium, webkit } = require(
  process.env.PLAYWRIGHT_MODULE || "playwright",
);

async function waitForServer(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Server did not start at ${url}`);
}

function startPreview(previewBin, listen, stateDir, cwd) {
  const proc = spawn(previewBin, ["-listen", listen, "-state", stateDir], {
    cwd,
    stdio: "pipe",
  });
  return proc;
}

async function stopPreview(proc) {
  if (!proc || proc.exitCode !== null) return;
  proc.kill("SIGTERM");
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      try {
        proc.kill("SIGKILL");
      } catch {}
      resolve();
    }, 3000);
    proc.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

(async () => {
  const rootDir = process.cwd();
  const desktopDir = path.join(rootDir, "apps", "desktop");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "soviff-provider-smoke-"));
  const repo = path.join(dir, "repo");
  const stateDir = path.join(dir, "state");
  const shotsDir = process.env.REVIEW_SCREENSHOTS || "/private/tmp/soviff-stage3-shots";
  await fs.mkdir(repo);
  await fs.mkdir(stateDir);
  await fs.mkdir(shotsDir, { recursive: true });

  const previewBin = path.join(dir, "preview");
  const fakeBin = path.join(dir, "fakeagent");
  buildFixture("preview", previewBin, desktopDir);
  buildFixture("fakeagent", fakeBin, desktopDir);

  const git = (...args) =>
    execFileSync("git", ["-C", repo, ...args], { stdio: "pipe" });
  git("init", "-b", "main");
  git("config", "user.name", "Soviff Test");
  git("config", "user.email", "test@example.invalid");
  await fs.writeFile(path.join(repo, "README.md"), "# Demo\n");
  git("add", ".");
  git("commit", "-m", "Initial");

  const scenario1 = path.join(dir, "scenario1.jsonl");
  await fs.writeFile(
    scenario1,
    [
      JSON.stringify({ op: "echo_meta" }),
      JSON.stringify({ op: "reasoning_delta", text: "Inspecting workspace before editing." }),
      JSON.stringify({ op: "text_delta", text: "Streaming part one. " }),
      JSON.stringify({ op: "sleep", ms: 200 }),
      JSON.stringify({ op: "text_delta", text: "Streaming part two." }),
      JSON.stringify({
        op: "plan",
        explanation: "Implementation steps",
        steps: [
          { step: "Inspect repository", status: "completed" },
          { step: "Write hello.txt with approval", status: "in_progress" },
        ],
      }),
      JSON.stringify({
        op: "approval",
        kind: "file_change",
        path: "hello.txt",
        content: "approved-content\n",
        write: true,
        reason: "Create hello.txt in repository",
        after_accept: "File hello.txt created after approval.",
        after_decline: "Edit declined by user.",
      }),
      JSON.stringify({ op: "usage", input: 32000, output_tokens: 8000, cached: 4000, context: 40000, window: 200000 }),
      JSON.stringify({ op: "turn_separator" }),
      JSON.stringify({
        op: "approval",
        kind: "file_change",
        always_ask: true,
        path: "blocked.txt",
        content: "must-not-exist\n",
        write: true,
        reason: "Attempt to create blocked.txt",
        after_accept: "Created blocked.txt.",
        after_decline: "Understood, blocked.txt was not created.",
      }),
      JSON.stringify({ op: "turn_separator" }),
      JSON.stringify({ op: "text_delta", text: "Starting interruptible task..." }),
      JSON.stringify({ op: "wait_interrupt", ms: 15000 }),
      JSON.stringify({ op: "turn_separator" }),
      JSON.stringify({ op: "text_delta", text: "Recovered cleanly on the same thread." }),
    ].join("\n") + "\n",
  );

  const scenario2 = path.join(dir, "scenario2.jsonl");
  await fs.writeFile(
    scenario2,
    [
      JSON.stringify({ op: "echo_meta" }),
      JSON.stringify({ op: "usage", input: 42000, output_tokens: 10000, cached: 6000, context: 52000, window: 200000 }),
    ].join("\n") + "\n",
  );

  const port = 17421 + Math.floor(Math.random() * 1000);
  const listen = `127.0.0.1:${port}`;
  const url = `http://${listen}`;
  let preview = startPreview(previewBin, listen, stateDir, desktopDir);

  const browser = await (
    process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium
  ).launch({
    headless: true,
    executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
  });

  try {
    await waitForServer(url);
    const page = await browser.newPage({ locale: "en-US", viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));

    const apiPost = async (op, data) => {
      const r = await page.request.post(`${url}/api/${op}`, { data });
      assert.equal(r.status(), 200, await r.text());
      return r.json();
    };

    await apiPost("agent/configure", {
      agent: {
        providers: [
          {
            id: "fake-codex",
            name: "Fake Codex",
            kind: "fake",
            binary: fakeBin,
            scenario: scenario1,
            model: "fake-pro",
          },
        ],
      },
    });

    const catalog = await apiPost("agent/models", {agent: {provider: "fake-codex"}});
    assert.ok(catalog.ok, catalog.detail);
    assert.ok(catalog.modelOptions["fake-pro"].serviceTiers.some((tier) => tier.id === "priority"));
    page.setDefaultTimeout(12000);
    const { composer, thread } = await openChat(page, url, repo, { provider: "fake-codex", model: "fake-pro" });
    const model = page.getByRole("button", { name: "Model", exact: true });
    const efforts = page.getByRole("radiogroup", { name: "Reasoning effort" }).getByRole("radio");
    await model.click();
    await page.getByRole("radio", { name: "Ultra", exact: true }).waitFor();
    assert.deepEqual(await efforts.allTextContents(), ["Low", "Med", "High", "XHigh", "Max", "Ultra"]);
    await page.getByRole("radio", { name: "Ultra", exact: true }).click();
    await model.click();
    const fast = page.getByRole("button", { name: "Fast", exact: true });
    await fast.click();
    await page.getByRole("option", { name: /^Fake Mini/ }).click();
    assert.deepEqual(await efforts.allTextContents(), ["Low", "Med"]);
    assert.equal(await fast.count(), 1);
    await page.getByRole("option", { name: /Fake Agent Model/ }).click();
    await page.getByRole("radio", { name: "Ultra", exact: true }).click();
    await page.getByRole("button", { name: /^Permissions:/ }).click();
    await page.getByRole("menuitemradio", { name: /^Ask for approval/ }).click();
    await composer.fill("Create hello.txt with approval");
    await composer.press("Enter");

    await page.locator("[data-native-chat-message-author='agent']:not([data-parked] *, .chat-layer[inert] *):visible", { hasText: "Streaming part one." }).waitFor({ timeout: 5000 });
    await page.locator("[data-native-chat-message-author='agent']:not([data-parked] *, .chat-layer[inert] *):visible", { hasText: "effort=ultra model=fake-pro tier=priority" }).waitFor();
    const approvalCard = page.getByRole("region", { name: "Approval request" });
    await approvalCard.waitFor({ timeout: 5000 });

    await page.screenshot({ path: path.join(shotsDir, "provider-approval-dark.png") });
    await page.evaluate(() => document.documentElement.classList.remove("dark"));
    await page.screenshot({ path: path.join(shotsDir, "provider-approval-light.png") });
    await page.evaluate(() => document.documentElement.classList.add("dark"));

    await approvalCard.getByRole("button", { name: /Allow/i }).first().click();
    await page.locator("[data-native-chat-message-author='agent']:not([data-parked] *, .chat-layer[inert] *):visible", { hasText: "File hello.txt created after approval." }).waitFor({ timeout: 5000 });

    const written = await fs.readFile(path.join(repo, "hello.txt"), "utf8");
    assert.equal(written, "approved-content\n");

    const ctxRing = page.getByRole("button", { name: /^Context .*% used/ });
    await ctxRing.waitFor({ timeout: 5000 });
    assert.match(await ctxRing.getAttribute("aria-label"), /20%/);

    await page.screenshot({ path: path.join(shotsDir, "provider-complete-dark.png") });
    await page.evaluate(() => document.documentElement.classList.remove("dark"));
    await page.screenshot({ path: path.join(shotsDir, "provider-complete-light.png") });
    await page.evaluate(() => document.documentElement.classList.add("dark"));

    await page.getByRole("button", { name: "Stop", exact: true }).waitFor({ state: "hidden" });
    await composer.fill("Try blocked.txt");
    await composer.press("Enter");
    await approvalCard.waitFor({ timeout: 5000 });
    await approvalCard.getByRole("button", { name: "Deny", exact: true }).click();
    await page.locator("[data-native-chat-message-author='agent']:not([data-parked] *, .chat-layer[inert] *):visible", { hasText: "Understood, blocked.txt was not created." }).waitFor({ timeout: 5000 });
    await assert.rejects(() => fs.stat(path.join(repo, "blocked.txt")));

    await page.getByRole("button", { name: "Stop", exact: true }).waitFor({ state: "hidden" });
    await composer.fill("Start long task");
    await composer.press("Enter");
    await page.locator("[data-native-chat-message-author='agent']:not([data-parked] *, .chat-layer[inert] *):visible", { hasText: "Starting interruptible task..." }).waitFor({ timeout: 5000 });
    const interrupt = page.waitForResponse((response) => response.url().endsWith("/api/thread/interrupt"));
    await page.getByRole("button", { name: "Stop" }).click();
    const stopped = await interrupt;
    assert.equal(stopped.status(), 200, await stopped.text());
    await page.getByRole("button", { name: "Stop", exact: true }).waitFor({ state: "hidden", timeout: 5000 });
    await page.locator('[data-native-chat-turn-status="settled"]').filter({ hasText: /^Interrupted after / }).waitFor();
    assert.equal((await apiPost("thread/get", { id: thread.id })).thread.status, "stopped");

    await model.click();
    await page.getByRole("radio", { name: "Ultra", exact: true }).click();
    await model.click();
    await fast.waitFor();
    if (await fast.getAttribute("aria-pressed") === "false") await fast.click();
    await page.keyboard.press("Escape");
    await composer.fill("Follow up after stop");
    await composer.press("Enter");
    const resumedTurn = page.locator("[data-native-chat-message-author='agent']:not([data-parked] *, .chat-layer[inert] *):visible", {
      hasText: "effort=ultra model=fake-pro tier=priority resumed=true turn=1 prompt=Follow up after stop",
    });
    await resumedTurn.waitFor({ timeout: 5000 });
    await approvalCard.getByRole("button", { name: /Allow/i }).first().click();

    await page.getByRole("button", { name: "Send", exact: true }).waitFor();
    await apiPost("agent/configure", {
      agent: {
        providers: [
          {
            id: "fake-codex",
            name: "Fake Codex",
            kind: "fake",
            binary: fakeBin,
            scenario: scenario2,
            model: "fake-pro",
          },
        ],
      },
    });

    const saved = (await apiPost("thread/get", { id: thread.id })).thread.settings;
    assert.equal(saved.effort, "ultra");
    assert.equal(saved.serviceTier, "priority");
    await stopPreview(preview);
    preview = startPreview(previewBin, listen, stateDir, desktopDir);
    await waitForServer(url);

    await page.reload();
    await page.getByRole("button", { name: /^Worked for/ }).last().click();
    await resumedTurn.waitFor({ timeout: 5000 });
    await model.click();
    await page.getByRole("radio", { name: "Ultra", exact: true, checked: true }).waitFor().catch(async error => { throw Error(error.message + "\n" + await page.locator("body").ariaSnapshot()); });
    await page.getByRole("button", { name: "Fast", exact: true, pressed: true }).click();
    await page.keyboard.press("Escape");
    await composer.fill("After restart resume");
    await composer.press("Enter");
    await page.locator("[data-native-chat-message-author='agent']:not([data-parked] *, .chat-layer[inert] *):visible", { hasText: "effort=ultra model=fake-pro tier=default resumed=true" }).waitFor({ timeout: 5000 });
    await page.getByRole("button", { name: /26% used/ }).waitFor();

    assert.deepEqual(errors, [], `Unexpected page errors: ${errors.join("; ")}`);
    console.log("PASS provider-runtime-smoke");
  } finally {
    await browser.close();
    await stopPreview(preview);
    await fs.rm(dir, { recursive: true, force: true });
  }
})();
