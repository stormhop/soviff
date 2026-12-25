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
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "soviff-timeline-sidebar-"));
  const repo = path.join(dir, "repo");
  const state = path.join(dir, "state");
  const port = 22100 + Math.floor(Math.random() * 7000);
  const url = `http://127.0.0.1:${port}`;
  let preview;
  let browser;

  try {
    await fs.mkdir(repo);
    await fs.mkdir(state);
    const git = (...args) => execFileSync("git", ["-C", repo, ...args], { stdio: "pipe" });
    git("init", "-b", "main");
    git("config", "user.name", "Soviff UI Smoke");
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
    const page = await browser.newPage({ locale: "en-US", viewport: { width: 1440, height: 900 } });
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
    const chatRoute = (workspaceId, threadId) => `${url}/#screen=workspaces&ws=${workspaceId}&tab=chat:${threadId}`;
    const openChat = async (workspaceId, threadId, title) => {
      await page.goto(chatRoute(workspaceId, threadId));
      await page.getByRole("tab", { name: title, exact: true, selected: true }).waitFor();
      await page.locator("[data-native-chat-prompt-editor]:not([data-parked] *, .chat-layer[inert] *):visible").waitFor();
    };
    const send = async (prompt) => {
      const composer = page.locator('[data-native-chat-prompt-editor][contenteditable="true"]:not([data-parked] *, .chat-layer[inert] *):visible');
      await composer.fill(prompt);
      const button = page.getByRole("button", { name: "Send", exact: true });
      await button.waitFor();
      const started = page.waitForResponse((response) => response.url().endsWith("/api/thread/send"));
      await button.click();
      return (await (await started).json());
    };
    async function waitForWorkspace(projectId, id, expected) {
      const deadline = Date.now() + 15000;
      let workspace;
      do {
        workspace = (await post("workspaces/list", { projectId })).find((item) => item.id === id);
        if (workspace?.setupState === expected) return workspace;
        if (workspace?.setupState === "failed") throw new Error(workspace.setupError);
        await new Promise((resolve) => setTimeout(resolve, 80));
      } while (Date.now() < deadline);
      throw new Error("Timed out waiting for workspace " + expected + ": " + JSON.stringify(workspace));
    }

    await configure(retryScenario);
    await post("settings/set", { patch: { onboarding: { done: true }, provider: "fake", mode: "ask", generatedChatTitles: false } });
    const project = await post("project/add", { path: repo });
    const [primary] = await post("workspaces/list", { projectId: project.id });
    const creating = await post("workspace/create", { projectId: project.id, name: "Retry this original prompt", runSetup: "skip" });
    const worktree = await waitForWorkspace(project.id, creating.id, "ready");
    const retryThread = await post("chat/create", { workspaceId: worktree.id, title: "Retry this original prompt", provider: "fake" });
    await openChat(worktree.id, retryThread.id, retryThread.title);
    const initial = await send("Retry this original prompt");
    assert.equal(initial.thread.id, retryThread.id);
    assert.equal(initial.thread.workspaceId, worktree.id);
    const checkedOut = execFileSync("git", ["-C", worktree.path, "branch", "--show-current"], { encoding: "utf8" });
    assert.equal(checkedOut.trim(), worktree.branch);
    await page.locator('[data-native-chat-notice="error"]').getByText(/Transient provider failure for retry smoke/).first().waitFor();
    assert.equal(await page.getByRole("button", { name: "Retry", exact: true }).count(), 0);
    await send("Retry this original prompt");
    await page.getByText("Retry completed with the original prompt.", { exact: true }).waitFor();
    await page.getByText(/prompt=Retry this original prompt/).waitFor();

    await configure(allowScenario);
    const allowThread = await post("chat/create", { workspaceId: primary.id, title: "Allow-rule first request", provider: "fake" });
    await openChat(primary.id, allowThread.id, allowThread.title);
    const allowed = await send("Allow-rule first request");
    assert.equal(allowed.thread.id, allowThread.id);
    const approval = page.getByRole("region", { name: "Approval request" });
    await approval.waitFor();
    const allowSnapshot = await post("thread/get", { id: allowThread.id });
    const pendingApproval = allowSnapshot.approvals.find((item) => item.status === "pending");
    assert.ok(pendingApproval);
    await post("approval/respond", { id: pendingApproval.id, decision: "always" });
    await page.getByText("Allow-rule scenario completed.", { exact: true }).waitFor();
    await page.getByRole("button", { name: /^Worked for/ }).last().click();
    await page.getByText("Rule-backed command completed.", { exact: true }).waitFor().catch(async (error) => { throw Error(error.message + "\n" + await page.locator("body").ariaSnapshot()); });
    const settings = await post("settings/get");
    assert.ok(settings.permissions.rules.some((rule) => rule.pattern === "go test ./..." && rule.tool === "Bash" && rule.provider === "fake" && rule.scope === "project"));

    await page.reload();
    await page.getByRole("tab", { name: allowThread.title, exact: true, selected: true }).waitFor();
    const automatic = await post("chat/create", { workspaceId: primary.id, title: "Unread automatic rule request", provider: "fake" });
    await openChat(primary.id, automatic.id, automatic.title);
    await page.getByRole("tab", { name: allowThread.title, exact: true }).click();
    const unreadTurn = await post("thread/send", { repo, id: automatic.id, provider: "fake", model: "fake-model", prompt: "Unread automatic rule request", settings: { mode: "ask" } });
    assert.equal(unreadTurn.thread.id, automatic.id);
    const automaticTab = page.getByRole("tab", { name: /Unread automatic rule request/ });
    await automaticTab.locator('[aria-label="Unread"]').waitFor();
    await automaticTab.click();
    await page.waitForFunction(() => {
      const tab = [...document.querySelectorAll('[role="tab"]')].find((item) => item.getAttribute("aria-label") === "Unread automatic rule request");
      return tab && !tab.querySelector('[aria-label="Unread"]');
    });
    const automaticSnapshot = await post("thread/get", { id: automatic.id });
    assert.ok(automaticSnapshot.approvals.some((approval) => approval.autoDecision === "allow" && approval.rule?.pattern === "go test ./..."));
    const afterRead = await post("threads/list", { repo });
    assert.equal(Boolean(afterRead.threads.find((thread) => thread.id === automatic.id).unread), false);

    const allowTab = page.getByRole("tab", { name: allowThread.title, exact: true });
    await allowTab.click({ button: "right" });
    const archiveResponse = page.waitForResponse((response) => response.url().endsWith("/api/thread/archive"));
    await page.getByRole("menuitem", { name: "Archive chat", exact: true }).click();
    assert.equal((await archiveResponse).status(), 200);
    await allowTab.waitFor({ state: "detached" });
    const archived = await post("threads/list", { repo, includeArchived: true });
    assert.ok(archived.threads.some((thread) => thread.id === allowThread.id && thread.archived));

    const deleteThread = await post("chat/create", { workspaceId: primary.id, title: "Delete this chat", provider: "fake" });
    await openChat(primary.id, deleteThread.id, deleteThread.title);
    const deleteTab = page.getByRole("tab", { name: deleteThread.title, exact: true });
    await deleteTab.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Delete chat…", exact: true }).click();
    const deleteDialog = page.getByRole("dialog", { name: "Permanently delete this chat and its history?" });
    await deleteDialog.getByRole("button", { name: "Delete", exact: true }).click();
    await deleteTab.waitFor({ state: "detached" });
    const remaining = await post("threads/list", { repo, includeArchived: true });
    assert.ok(!remaining.threads.some((thread) => thread.id === deleteThread.id));

    await openChat(worktree.id, retryThread.id, retryThread.title);
    const side = page.locator(".ws-sidebar");
    await side.getByRole("button", { name: "Filter workspace visibility" }).click();
    await page.getByRole("menuitemcheckbox", { name: "Workspace details" }).click();
    const worktreeCard = side.locator(`[data-card="${worktree.id}"]`);
    await worktreeCard.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Delete workspace…", exact: true }).click();
    const removal = page.getByRole("dialog", { name: "Delete " + worktree.displayName + "?" });
    await removal.getByRole("button", { name: "Delete", exact: true }).click();
    await removal.waitFor({ state: "hidden" });
    await assert.rejects(() => fs.stat(worktree.path), { code: "ENOENT" });
    const workspaces = await post("workspaces/list", { projectId: project.id });
    assert.ok(!workspaces.some((workspace) => workspace.id === worktree.id));
    assert.deepEqual(errors, [], errors.join("\n"));
    console.log("PASS: Retry in a real workspace, project-scoped Always allow, unread chat, chat archive and deletion, and workspace deletion.");
  } finally {
    if (browser) await browser.close();
    await stopPreview(preview);
    await fs.rm(dir, { recursive: true, force: true });
  }
}

smoke().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
