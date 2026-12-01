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
      const response = await fetch(url);
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Preview did not start at ${url}`);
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

async function smoke() {
  const root = process.cwd();
  const desktop = path.join(root, "apps", "desktop");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "hunklo-timeline-sidebar-"));
  const repo = path.join(dir, "repo");
  const state = path.join(dir, "state");
  const port = 22100 + Math.floor(Math.random() * 7000);
  const url = `http://127.0.0.1:${port}`;
  const worktrees = new Set();
  let preview;
  let browser;

  try {
    await fs.mkdir(repo);
    await fs.mkdir(state);
    const git = (...args) => execFileSync("git", ["-C", repo, ...args], { stdio: "pipe" });
    git("init", "-b", "main");
    git("config", "user.name", "Hunklo UI Smoke");
    git("config", "user.email", "test@example.invalid");
    await fs.writeFile(path.join(repo, "README.md"), "# Timeline and sidebar smoke\n");
    git("add", ".");
    git("commit", "-m", "Initial");

    const goBin = process.env.GO_BIN || "/usr/local/go/bin/go";
    const previewBin = path.join(dir, "preview");
    const fakeBin = path.join(dir, "fakeagent");
    execFileSync(goBin, ["build", "-o", previewBin, "./cmd/preview"], { cwd: desktop, stdio: "inherit" });
    execFileSync(goBin, ["build", "-o", fakeBin, "./cmd/fakeagent"], { cwd: desktop, stdio: "inherit" });

    const retryScenario = path.join(dir, "retry.jsonl");
    await fs.writeFile(retryScenario, [
      { op: "error", message: "Transient provider failure for retry smoke." },
      { op: "turn_separator" },
      { op: "echo_meta" },
      { op: "text_delta", text: "Retry completed with the original prompt." },
    ].map((step) => JSON.stringify(step)).join("\n") + "\n");
    const allowScenario = path.join(dir, "allow.jsonl");
    await fs.writeFile(allowScenario, [
      { op: "sleep", ms: 500 },
      { op: "approval", kind: "command", command: "go test ./...", always_ask: true, reason: "Run the project tests.", after_accept: "Rule-backed command completed." },
      { op: "text_delta", text: "Allow-rule scenario completed." },
    ].map((step) => JSON.stringify(step)).join("\n") + "\n");

    preview = spawn(previewBin, ["-listen", `127.0.0.1:${port}`, "-state", state], { cwd: desktop, stdio: "pipe" });
    browser = await (process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium).launch({
      headless: true,
      executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
    });
    await waitForServer(url);
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message + " " + error.stack));
    const post = async (route, data = {}) => {
      const response = await page.request.post(`${url}/api/${route}`, { data });
      assert.equal(response.status(), 200, await response.text());
      return response.json();
    };
    const configure = (scenario) => post("agent/configure", {
      agent: { providers: [{ id: "fake", name: "Fake agent", kind: "fake", binary: fakeBin, scenario, model: "fake-model" }] },
    });
    const send = async (prompt) => {
      const composer = page.locator(".composer textarea");
      await composer.fill(prompt);
      await page.locator('.composer button[aria-label="Send"]:enabled').waitFor();
      const started = page.waitForResponse((response) => response.url().endsWith("/api/thread/send"));
      await composer.press("Enter");
      const snapshot = await (await started).json();
      if (snapshot.thread.worktree) worktrees.add(snapshot.thread.worktree);
      return snapshot;
    };
    const threadByPrompt = (prompt) => page.locator(".thread").filter({ hasText: prompt });
    const newThread = async () => {
      await page.getByRole("button", { name: "New thread", exact: true }).click();
      await page.locator(".composer textarea").waitFor();
    };

    await configure(retryScenario);
    await post("settings/set", { patch: { provider: "fake", mode: "ask", worktree: false } });
    await page.goto(url);
    await page.getByLabel("Project folder path").fill(repo);
    await page.getByRole("button", { name: "Open", exact: true }).click();
    await page.locator(".composer").waitFor();
    await page.getByRole("button", { name: "Isolation", exact: true }).click();
    await page.locator(".pop").getByRole("button", { name: /New worktree/ }).click();
    const retryThread = await send("Retry this original prompt");
    assert.ok(retryThread.thread.worktree, "retry thread should use a worktree");
    await page.locator(".limit-card").filter({ hasText: "Transient provider failure for retry smoke." }).first().waitFor();
    await page.locator(".limit-card").getByRole("button", { name: "Retry", exact: true }).first().click();
    await page.getByText("Retry completed with the original prompt.", { exact: true }).waitFor();
    await page.getByText(/prompt=Retry this original prompt/).waitFor();
    const retryId = retryThread.thread.id;

    await configure(allowScenario);
    await newThread();
    const allowThread = await send("Allow-rule first request");
    await page.getByRole("region", { name: "Approval request" }).waitFor();
    await page.getByRole("button", { name: "Always allow", exact: true }).click();
    await page.getByText("Rule-backed command completed.", { exact: true }).waitFor();
    const allowId = allowThread.thread.id;
    let settings = await post("settings/get");
    assert.ok(settings.permissions.rules.some((rule) => rule.pattern === "go test ./..." && rule.tool === "Bash" && rule.provider === "fake" && rule.scope === "project"));

    await page.reload();
    await threadByPrompt("Allow-rule first request").click();
    await page.locator(".resolved").filter({ hasText: "Always allowed" }).waitFor();

    await newThread();
    const automaticThread = await send("Unread automatic rule request");
    const automaticId = automaticThread.thread.id;
    await threadByPrompt("Retry this original prompt").click();
    const unreadThread = page.getByRole("button", { name: "Unread: Unread automatic rule request", exact: true });
    await unreadThread.waitFor();
    await unreadThread.click();
    await Promise.race([
      page.getByText(/Allowed by rule/).waitFor(),
      page.getByRole("region", { name: "Approval request" }).waitFor(),
      page.getByText("Allow-rule scenario completed.", { exact: true }).waitFor(),
    ]);
    const projectedThread = await post("thread/get", { id: automaticId });
    assert.ok(projectedThread.approvals.some((approval) => approval.autoDecision === "allow" && approval.rule?.pattern === "go test ./..."), JSON.stringify(projectedThread.approvals));
    await page.waitForFunction(() => document.querySelector(".timeline")?.innerText.includes("Allowed by rule go test ./..."));
    await page.reload();
    await threadByPrompt("Unread automatic rule request").click();
    await page.waitForFunction(() => document.querySelector(".timeline")?.innerText.includes("Allowed by rule go test ./..."));
    const afterReload = await post("thread/get", { id: automaticId });
    assert.ok(afterReload.approvals.some((approval) => approval.autoDecision === "allow" && approval.rule?.pattern === "go test ./..."));

    await threadByPrompt("Allow-rule first request").click({ button: "right" });
    await page.getByRole("button", { name: "Archive thread", exact: true }).click();
    await threadByPrompt("Allow-rule first request").waitFor({ state: "detached" });
    assert.ok(page.url().includes(automaticId));
    const archived = await post("threads/list", { repo, includeArchived: true });
    assert.ok(archived.threads.some((thread) => thread.id === allowId && thread.archived));
    await page.reload();
    await page.getByRole("button", { name: "Archived threads", exact: true }).click();
    const archive = page.getByRole("dialog", { name: "Archived threads" });
    await archive.getByRole("button", { name: "Restore" }).click();
    await archive.getByText("No archived threads").waitFor();
    await archive.getByRole("button", { name: "Close" }).click();
    await threadByPrompt("Allow-rule first request").press("Shift+F10");
    await page.getByRole("button", { name: "Rename thread", exact: true }).click();
    await page.getByLabel("Thread title").fill("Restored chat");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await threadByPrompt("Restored chat").waitFor();
    assert.ok(page.url().includes(automaticId));

    await threadByPrompt("Retry this original prompt").click();
    await page.getByRole("button", { name: "Thread actions", exact: true }).click();
    await page.getByRole("button", { name: "Delete thread", exact: true }).click();
    const confirmation = page.getByRole("alertdialog", { name: "Delete thread and worktree?" });
    await confirmation.waitFor();
    await confirmation.getByRole("button", { name: "Cancel", exact: true }).click();
    assert.ok(await fs.stat(retryThread.thread.worktree));
    assert.equal((await post("threads/list", { repo })).threads.some((thread) => thread.id === retryId), true);

    await page.getByRole("button", { name: "Thread actions", exact: true }).click();
    await page.getByRole("button", { name: "Delete thread", exact: true }).click();
    await page.getByRole("alertdialog", { name: "Delete thread and worktree?" }).getByRole("button", { name: "Delete thread and worktree", exact: true }).click();
    await threadByPrompt("Retry this original prompt").waitFor({ state: "detached" });
    await assert.rejects(() => fs.stat(retryThread.thread.worktree));
    const remaining = await post("threads/list", { repo, includeArchived: true });
    assert.equal(remaining.threads.some((thread) => thread.id === retryId), false);
    assert.deepEqual(errors, [], errors.join("\n"));
    console.log("PASS: Retry, project-scoped Always allow, rule-backed approval after reload, unread badge, archive and confirmed worktree deletion.");
  } finally {
    if (browser) await browser.close();
    await stopPreview(preview);
    for (const worktree of worktrees) {
      try {
        execFileSync("git", ["-C", repo, "worktree", "remove", "--force", worktree], { stdio: "pipe" });
      } catch {
        await fs.rm(worktree, { recursive: true, force: true });
      }
    }
    try {
      execFileSync("git", ["-C", repo, "worktree", "prune"], { stdio: "pipe" });
    } catch {}
    await fs.rm(dir, { recursive: true, force: true });
  }
}

smoke().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
