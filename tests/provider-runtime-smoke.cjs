const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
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
  const goBin = process.env.GO_BIN || "/usr/local/go/bin/go";
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "hunklo-provider-smoke-"));
  const repo = path.join(dir, "repo");
  const stateDir = path.join(dir, "state");
  const shotsDir = process.env.REVIEW_SCREENSHOTS || "/private/tmp/hunklo-stage3-shots";
  await fs.mkdir(repo);
  await fs.mkdir(stateDir);
  await fs.mkdir(shotsDir, { recursive: true });

  const previewBin = path.join(dir, "preview");
  const fakeBin = path.join(dir, "fakeagent");
  execFileSync(goBin, ["build", "-o", previewBin, "./cmd/preview"], { cwd: desktopDir, stdio: "inherit" });
  execFileSync(goBin, ["build", "-o", fakeBin, "./cmd/fakeagent"], { cwd: desktopDir, stdio: "inherit" });

  const git = (...args) =>
    execFileSync("git", ["-C", repo, ...args], { stdio: "pipe" });
  git("init", "-b", "main");
  git("config", "user.name", "Hunklo Test");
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
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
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
    await page.goto(url);
    await page.getByLabel("Project folder path").fill(repo);
    await page.getByRole("button", { name: "Open", exact: true }).click();
    await page.locator(".composer").waitFor();

    await page.getByRole("button", { name: "Model" }).click();
    await page.locator(".pop").getByRole("button", { name: "fake-pro" }).click();

    const effort = page.getByRole("button", { name: "Reasoning effort" });
    await page.getByRole("button", { name: "Speed: Standard" }).waitFor();
    await effort.click();
    assert.deepEqual(await page.locator(".menu-effort .grow").allTextContents(), ["Low", "Medium", "High", "Extra high", "Max", "Ultra"]);
    await page.locator(".pop").getByRole("button", { name: "Ultra", exact: true }).click();
    await page.getByRole("button", { name: "Speed: Standard" }).click();
    await page.locator(".pop").getByRole("button", { name: "Fast 1.5x speed" }).click();
    await page.getByRole("button", { name: "Model", exact: true }).click();
    await page.locator(".pop").getByRole("button", { name: "fake-mini" }).click();
    assert.equal(await page.getByRole("button", {name: /^Speed:/}).count(), 0);
    assert.equal(await effort.innerText(), "Low");
    await effort.click();
    assert.deepEqual(await page.locator(".menu-effort .grow").allTextContents(), ["Low", "Medium"]);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Model", exact: true }).click();
    await page.locator(".pop").getByRole("button", { name: "fake-pro" }).click();
    await page.getByRole("button", {name: "Speed: Fast"}).waitFor();
    await page.getByRole("button", { name: /^Permissions:/ }).click();
    await page.locator(".pop").getByRole("button", { name: /Ask/i }).click();

    await page.locator(".composer textarea").fill("Create hello.txt with approval");
    await page.locator(".composer textarea").press("Enter");

    await page.locator(".msg-assistant", { hasText: "Streaming part one." }).waitFor({ timeout: 5000 });
    await page.locator(".msg-assistant", { hasText: "effort=ultra model=fake-pro tier=priority" }).waitFor();
    const approvalCard = page.locator(".card.approval");
    await approvalCard.waitFor({ timeout: 5000 });
    assert.match(await page.locator(".run-strip").innerText(), /Waiting for approval/);

    await page.screenshot({ path: path.join(shotsDir, "provider-approval-dark.png") });
    await page.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));
    await page.screenshot({ path: path.join(shotsDir, "provider-approval-light.png") });
    await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));

    await approvalCard.getByRole("button", { name: /Allow/i }).first().click();
    await page.locator(".msg-assistant", { hasText: "File hello.txt created after approval." }).waitFor({ timeout: 5000 });

    const written = await fs.readFile(path.join(repo, "hello.txt"), "utf8");
    assert.equal(written, "approved-content\n");

    const ctxRing = page.locator(".ctx-ring");
    await ctxRing.waitFor({ timeout: 5000 });
    assert.match(await ctxRing.innerText(), /20%/);

    await page.screenshot({ path: path.join(shotsDir, "provider-complete-dark.png") });
    await page.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));
    await page.screenshot({ path: path.join(shotsDir, "provider-complete-light.png") });
    await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));

    await page.locator(".composer textarea").fill("Try blocked.txt");
    await page.locator(".composer textarea").press("Enter");
    await approvalCard.waitFor({ timeout: 5000 });
    await approvalCard.getByRole("button", { name: /Deny/i }).click();
    await page.locator(".msg-assistant", { hasText: "Understood, blocked.txt was not created." }).waitFor({ timeout: 5000 });
    await assert.rejects(() => fs.stat(path.join(repo, "blocked.txt")));

    await page.locator(".composer textarea").fill("Start long task");
    await page.locator(".composer textarea").press("Enter");
    await page.locator(".msg-assistant", { hasText: "Starting interruptible task..." }).waitFor({ timeout: 5000 });
    const interrupt = page.waitForResponse((response) => response.url().endsWith("/api/thread/interrupt"));
    await page.locator(".run-strip").getByRole("button", { name: "Stop" }).click();
    const stopped = await interrupt;
    assert.equal(stopped.status(), 200, await stopped.text());
    await page.locator(".run-strip").waitFor({ state: "hidden", timeout: 5000 });

    await page.locator(".composer textarea").fill("Follow up after stop");
    await page.locator(".composer textarea").press("Enter");
    await page.locator(".msg-assistant", { hasText: "Recovered cleanly on the same thread." }).waitFor({ timeout: 5000 });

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

    await stopPreview(preview);
    preview = startPreview(previewBin, listen, stateDir, desktopDir);
    await waitForServer(url);

    await page.reload();
    await page.locator(".msg-assistant", { hasText: "Recovered cleanly on the same thread." }).waitFor({ timeout: 5000 });
    await page.getByRole("button", {name: "Speed: Fast"}).click();
    await page.locator(".pop").getByRole("button", {name: "Standard", exact: true}).click();
    await page.locator(".composer textarea").fill("After restart resume");
    await page.locator(".composer textarea").press("Enter");
    await page.locator(".msg-assistant", { hasText: "effort=ultra model=fake-pro tier=default resumed=true" }).waitFor({ timeout: 5000 });
    assert.match(await ctxRing.innerText(), /26%/);

    assert.deepEqual(errors, [], `Unexpected page errors: ${errors.join("; ")}`);
    console.log("PASS provider-runtime-smoke");
  } finally {
    await browser.close();
    await stopPreview(preview);
    await fs.rm(dir, { recursive: true, force: true });
  }
})();
