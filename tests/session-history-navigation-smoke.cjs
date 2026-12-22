const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawn } = require("node:child_process");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function restartPreview(preview, env) {
  const prior = preview.process;
  if (prior.exitCode === null) {
    prior.kill("SIGTERM");
    await new Promise(resolve => prior.once("exit", resolve));
  }
  const address = new URL(preview.url).host;
  const next = spawn(path.join(preview.dir, "preview"), [
    "-listen", address,
    "-state", preview.state,
    "-assets", path.join(preview.dir, "assets"),
  ], { cwd: path.join(process.cwd(), "apps", "desktop"), env, stdio: "pipe" });
  let log = "";
  next.stdout.on("data", chunk => { log += chunk.toString(); });
  next.stderr.on("data", chunk => { log += chunk.toString(); });
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (next.exitCode !== null) throw new Error("Preview restart failed: " + log);
    try {
      if (log.includes("Preview listening at " + preview.url + "\n") && (await fetch(preview.url)).ok) {
        preview.process = next;
        const closeOriginal = preview.close.bind(preview);
        preview.close = async () => {
          if (next.exitCode === null) {
            next.kill("SIGTERM");
            await new Promise(resolve => {
              const timer = setTimeout(() => {
                next.kill("SIGKILL");
                resolve();
              }, 3000);
              next.once("exit", () => {
                clearTimeout(timer);
                resolve();
              });
            });
          }
          await closeOriginal();
        };
        return;
      }
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  next.kill("SIGTERM");
  throw new Error("Preview did not restart: " + log);
}

async function smoke() {
  const fakeHome = await fs.mkdtemp(path.join(os.tmpdir(), "soviff-session-history-home-"));
  const preview = await startTempPreview("soviff-session-history-", { ...process.env, HOME: fakeHome });
  let browser;
  try {
    const post = async (route, data) => {
      const response = await fetch(preview.url + "/api/" + route, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      const body = await response.text();
      assert.equal(response.status, 200, body);
      return JSON.parse(body);
    };
    const projectAPath = path.join(preview.dir, "project-a");
    const projectBPath = path.join(preview.dir, "project-b");
    const externalRepo = path.join(preview.dir, "project-b-linked-worktree");
    await fs.mkdir(projectAPath);
    await fs.mkdir(projectBPath);
    for (const repo of [projectAPath, projectBPath]) {
      execFileSync("git", ["init", "-q", repo]);
      execFileSync("git", ["-C", repo, "config", "user.name", "Session Smoke"]);
      execFileSync("git", ["-C", repo, "config", "user.email", "session@example.test"]);
      await fs.writeFile(path.join(repo, "README.md"), "Session history test\n");
      execFileSync("git", ["-C", repo, "add", "."]);
      execFileSync("git", ["-C", repo, "commit", "-qm", "Initial project"]);
    }
    execFileSync("git", ["-C", projectBPath, "worktree", "add", "-b", "history-linked", externalRepo]);
    const externalRoot = await fs.realpath(externalRepo);
    const projectA = await post("project/add", { path: projectAPath });
    const projectB = await post("project/add", { path: projectBPath });
    const [workspaceA] = await post("workspaces/list", { projectId: projectA.id });
    const [workspaceB] = await post("workspaces/list", { projectId: projectB.id });
    const fakeBinary = path.join(preview.dir, "fakeagent");
    execFileSync("go", ["build", "-o", fakeBinary, "./cmd/fakeagent"], { cwd: "apps/desktop" });
    await post("agent/configure", { agent: { providers: [
      { id: "codex", name: "Codex", kind: "codex", binary: "/bin/true", model: "test-model" },
      { id: "fake", name: "Fake", kind: "fake", binary: fakeBinary, model: "fake-pro" },
    ] } });
    const externalTranscript = path.join(fakeHome, ".codex", "sessions", "2026", "12", "04", "rollout-external.jsonl");
    await fs.mkdir(path.dirname(externalTranscript), { recursive: true });
    const transcriptRow = (type, payload) => JSON.stringify({ timestamp: "2026-12-04T10:00:00Z", type, payload });
    await fs.writeFile(externalTranscript, [
      transcriptRow("session_meta", { id: "codex-external", cwd: externalRoot, timestamp: "2026-12-04T10:00:00Z" }),
      transcriptRow("response_item", { type: "message", role: "user", content: [{ type: "input_text", text: "External source project task" }] }),
      transcriptRow("response_item", { type: "message", role: "assistant", content: [{ type: "output_text", text: "External task complete" }] }),
    ].join("\n") + "\n");
    const unavailablePath = path.join(preview.dir, "unavailable-original-directory");
    const unavailableTranscript = path.join(fakeHome, ".codex", "sessions", "2026", "12", "04", "rollout-unavailable.jsonl");
    await fs.writeFile(unavailableTranscript, [
      transcriptRow("session_meta", { id: "codex-unavailable", cwd: unavailablePath, timestamp: "2026-12-04T10:00:00Z" }),
      transcriptRow("response_item", { type: "message", role: "user", content: [{ type: "input_text", text: "Unavailable external task" }] }),
      transcriptRow("response_item", { type: "message", role: "assistant", content: [{ type: "output_text", text: "Unavailable task complete" }] }),
    ].join("\n") + "\n");
    const chatA = await post("chat/create", { workspaceId: workspaceA.id, title: "Project A chat" });
    const chatB = await post("chat/create", { workspaceId: workspaceB.id, title: "Project B chat", provider: "fake" });
    await post("thread/send", { id: chatB.id, repo: workspaceB.path, prompt: "Keep this original chat unchanged" });
    let originalB;
    for (let i = 0; i < 120; i++) {
      originalB = await post("thread/get", { id: chatB.id });
      if (originalB.turns.at(-1)?.checkpointAfter) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.equal(originalB.turns.at(-1)?.status, "completed");
    assert.ok(execFileSync("sqlite3", [path.join(preview.state, "soviff.db"), `SELECT remote_id FROM threads WHERE id='${chatB.id}'`], { encoding: "utf8" }).trim());
    let originalA;
    for (let i = 0; i < 120; i++) {
      originalA = await post("thread/get", { id: chatA.id });
      if (!originalA.turns.length || originalA.turns.at(-1).checkpointAfter) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(preview.url + "/#screen=workspaces&ws=" + workspaceA.id + "&tab=chat:" + chatA.id);
    await page.locator('[data-workspace-layout="' + workspaceA.id + '"]').waitFor();
    const sidebar = page.locator(".agents-page");
    const openAgents = async () => {
      await page.getByRole("navigation", { name: "App navigation" }).getByRole("button", { name: "Agents", exact: true }).click();
      await sidebar.waitFor();
    };
    await openAgents();
    await page.getByRole("button", { name: "Session scope" }).click();
    await page.getByRole("menuitemradio", { name: "All projects" }).click();
    await sidebar.getByRole("button", { name: "Project B chat", exact: true }).waitFor();
    const bucket = name => sidebar.locator(".agents-filters").getByRole("button", { name: new RegExp("^" + name + " ") });
    await bucket("Opened").click();
    await sidebar.getByRole("button", { name: "Project A chat", exact: true }).waitFor();
    assert.equal(await sidebar.getByRole("button", { name: "Project B chat", exact: true }).count(), 0);
    await bucket("Closed").click();
    await sidebar.getByRole("button", { name: "Project B chat", exact: true }).waitFor();
    await bucket("From disk").click();
    await sidebar.getByRole("button", { name: "External source project task", exact: true }).waitFor();
    assert.equal(await sidebar.getByRole("button", { name: "Project A chat", exact: true }).count(), 0);
    await bucket("All").click();
    await sidebar.getByRole("button", { name: "Actions for Project B chat", exact: true }).click();
    await page.getByRole("menuitem", { name: "Resume in Worktree", exact: true }).click();
    await page.waitForURL(new RegExp("ws=" + workspaceB.id));
    await page.locator('.workspace-tab[data-kind="agent-session"][data-active="true"]').getByRole("tab", { name: "Project B chat" }).waitFor();
    assert.equal((await post("workspaces/list", {})).find(workspace => workspace.id === workspaceB.id).isSleeping, false);
    const searchB = await post("sessions/search", { workspaceId: workspaceA.id, action: "all" });
    assert.equal(searchB.find(row => row.id === chatB.id).workspaceId, workspaceB.id);
    await openAgents();
    const workspaceSidebar = sidebar;
    await workspaceSidebar.getByRole("button", { name: "Actions for Project B chat", exact: true }).click();
    const [forkResponse] = await Promise.all([
      page.waitForResponse(response => response.url().endsWith("/api/thread/fork")),
      page.getByRole("menuitem", { name: "Resume in New Chat", exact: true }).click(),
    ]);
    assert.equal(forkResponse.status(), 200, await forkResponse.text());
    const forkSnapshot = await forkResponse.json();
    assert.notEqual(forkSnapshot.thread.id, chatB.id);
    assert.equal(forkSnapshot.thread.workspaceId, workspaceB.id);
    assert.equal(forkSnapshot.turns.length, 1);
    assert.equal(forkSnapshot.items.length, originalB.items.length);
    await page.waitForTimeout(700);
    await openAgents();
    await post("workspace/sleep", { ids: [workspaceB.id] });
    await workspaceSidebar.getByRole("button", { name: "Actions for Project B chat", exact: true }).click();
    await page.getByRole("menuitem", { name: "Resume in Worktree", exact: true }).click();
    await page.locator('.workspace-tab[data-kind="agent-session"][data-active="true"]').getByRole("tab", { name: "Project B chat", exact: true }).waitFor();
    assert.equal((await post("workspaces/list", {})).find(workspace => workspace.id === workspaceB.id).isSleeping, false);
    await page.getByRole("tab", { name: /Project B chat.*fork/ }).click();
    const layout = await post("workspace/layout/get", { workspaceId: workspaceB.id });
    assert.equal(layout.tabs.filter(tab => tab.contentType === "agent-session" && tab.entityId === chatB.id).length, 1);
    assert.equal(layout.tabs.filter(tab => tab.contentType === "agent-session" && tab.entityId === forkSnapshot.thread.id).length, 1);
    const activeGroup = layout.groups.find(group => group.id === layout.activeGroupId);
    assert.equal(layout.tabs.find(tab => tab.id === activeGroup.activeTabId).entityId, forkSnapshot.thread.id);
    await restartPreview(preview, { ...process.env, HOME: fakeHome });
    await page.reload();
    await page.locator('.workspace-tab[data-kind="agent-session"][data-active="true"]').getByRole("tab", { name: /Project B chat.*fork/ }).waitFor();
    await page.locator('.workspace-tab[data-active="true"] .tab-close').click();
    await page.locator('.workspace-tab[data-kind="agent-session"][data-active="true"]').getByRole("tab", { name: "Project B chat", exact: true }).waitFor();
    await page.getByRole("tab", { name: "Project B chat", exact: true }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Split right", exact: true }).click();
    await page.locator("[data-tab-pane]").nth(1).waitFor();
    await page.waitForTimeout(700);
    const splitLayout = await post("workspace/layout/get", { workspaceId: workspaceB.id });
    const originalTab = splitLayout.tabs.find(tab => tab.contentType === "agent-session" && tab.entityId === chatB.id);
    assert.ok(splitLayout.groups.length > 1, JSON.stringify(splitLayout));
    const originalGroupId = originalTab.groupId;
    const companionGroupId = splitLayout.groups.find(group => group.id !== originalGroupId).id;
    const paneCompanion = await post("chat/create", { workspaceId: workspaceB.id, title: "Pane companion chat" });
    const companionTab = {
      ...originalTab,
      id: "chat:" + paneCompanion.id,
      entityId: paneCompanion.id,
      label: paneCompanion.title,
      groupId: originalGroupId,
      createdAt: Date.now(),
      sortOrder: splitLayout.groups.find(group => group.id === originalGroupId).tabOrder.length,
    };
    splitLayout.tabs.push(companionTab);
    splitLayout.groups.find(group => group.id === originalGroupId).tabOrder.push(companionTab.id);
    splitLayout.activeGroupId = companionGroupId;
    await post("workspace/layout/set", { workspaceId: workspaceB.id, layout: splitLayout });
    await page.reload();
    await page.locator('[data-workspace-layout="' + workspaceB.id + '"]').waitFor();
    await page.locator('.workspace-tab[data-kind="agent-session"][data-active="true"]').getByRole("tab", { name: "Project B chat", exact: true }).waitFor();
    await page.getByRole("button", { name: "Close Project B chat", exact: true }).click();
    await page.locator('[data-tab-pane="' + companionGroupId + '"]').click();
    await page.waitForTimeout(700);
    await restartPreview(preview, { ...process.env, HOME: fakeHome });
    await page.reload();
    await page.locator('[data-workspace-layout="' + workspaceB.id + '"]').waitFor();
    await page.locator('[data-tab-pane="' + companionGroupId + '"]').waitFor();
    await openAgents();
    await page.getByRole("button", { name: "Actions for Project B chat", exact: true }).click();
    await page.getByRole("menuitem", { name: "Resume in Worktree", exact: true }).click();
    await page.locator('.workspace-tab[data-kind="agent-session"][data-active="true"]').getByRole("tab", { name: "Project B chat", exact: true }).waitFor();
    await page.waitForTimeout(700);
    let restoredLayout = await post("workspace/layout/get", { workspaceId: workspaceB.id });
    assert.equal(restoredLayout.tabs.find(tab => tab.contentType === "agent-session" && tab.entityId === chatB.id).groupId, originalGroupId);
    assert.equal(restoredLayout.activeGroupId, originalGroupId);
    await page.reload();
    await page.locator('.workspace-tab[data-kind="agent-session"][data-active="true"]').getByRole("tab", { name: "Project B chat", exact: true }).waitFor();
    restoredLayout = await post("workspace/layout/get", { workspaceId: workspaceB.id });
    assert.equal(restoredLayout.tabs.find(tab => tab.contentType === "agent-session" && tab.entityId === chatB.id).groupId, originalGroupId);
    assert.equal(restoredLayout.activeGroupId, originalGroupId);
    await openAgents();
    const externalSearch = page.waitForResponse(response =>
      response.url().endsWith("/api/sessions/agents") && response.request().postDataJSON().query === "External task complete",
    );
    await page.getByRole("searchbox", {name:"Search sessions"}).fill("External task complete");
    assert.ok((await externalSearch).ok());
    await page.getByRole("button", {name:"External source project task", exact:true}).waitFor();
    await page.locator('[aria-label="Refresh session history"][aria-busy="false"]').waitFor();
    await page.getByRole("button", { name: "External source project task", exact: true }).click();
    const details=page.getByRole("region",{name:"Session details"});
    await details.getByText("External task complete", {exact:true}).waitFor();
    await page.getByRole("button", {name: "Actions for External source project task",exact:true}).click();
    await page.getByRole("menuitem", {name:"Open Log",exact:true}).click();
    const transcriptBeforeImport=page.getByRole("log",{name:"Session transcript"});
    await transcriptBeforeImport.getByText("External task complete",{exact:true}).waitFor();
    assert.equal((await post("workspaces/list",{projectId:projectB.id})).length,1);
    await page.keyboard.press("Escape");
    await page.getByRole("button",{name:"Clear session search"}).click();
    await page.locator("[data-history-group]").first().waitFor();
    await details.getByRole("region", {name:"Latest turns"}).waitFor();
    if(process.env.REVIEW_SCREENSHOTS){
      await fs.mkdir(process.env.REVIEW_SCREENSHOTS,{recursive:true});
      await details.scrollIntoViewIfNeeded();
      await page.mouse.move(2,2);
      await page.screenshot({path:path.join(process.env.REVIEW_SCREENSHOTS,"history-session-details.png"),animations:"disabled"});
    }
    await details.getByRole("button", { name: "Import", exact: true }).click();
    await page.waitForURL(/screen=workspaces/);
    const externalWorkspaces = await post("workspaces/list", { projectId: projectB.id });
    assert.equal((await post("projects/list", {})).length, 2);
    assert.equal(externalWorkspaces.length, 2);
    const linkedWorkspace = externalWorkspaces.find(workspace => workspace.path === externalRoot);
    assert.ok(linkedWorkspace);
    assert.equal(linkedWorkspace.isMain, false);
    assert.equal(linkedWorkspace.projectId, projectB.id);
    await page.locator('.workspace-tab[data-kind="agent-session"][data-active="true"]').getByRole("tab", { name: "External source project task", exact: true }).waitFor();
    await openAgents();
    const linkedChatRow = page.getByRole("button", { name: "External source project task", exact: true });
    await linkedChatRow.waitFor();
    await linkedChatRow.click();
    await page.getByRole("region", {name:"Latest turns"}).waitFor();
    await page.getByText("External source project task", { exact: true }).last().waitFor();
    await page.getByRole("button", { name: "Actions for External source project task", exact: true }).click();
    await page.getByRole("menuitem", { name: "Open Log", exact: true }).click();
    const rawTranscript = page.getByRole("log", { name: "Session transcript" });
    await rawTranscript.getByText("External source project task", { exact: true }).waitFor();
    await rawTranscript.getByText("External task complete", { exact: true }).waitFor();
    await page.keyboard.press("Escape");
    const openOriginalLinked = page.getByRole("button", { name: "Open original External source project task", exact: true });
    await openOriginalLinked.click();
    await page.waitForURL(/screen=workspaces/);
    await openAgents();
    await openOriginalLinked.click();
    await page.waitForTimeout(700);
    const linkedLayout = await post("workspace/layout/get", { workspaceId: linkedWorkspace.id });
    const importedChatId = linkedLayout.tabs.find(tab => tab.contentType === "agent-session" && tab.label === "External source project task")?.entityId;
    assert.ok(importedChatId);
    assert.equal(linkedLayout.tabs.filter(tab => tab.contentType === "agent-session" && tab.entityId === importedChatId).length, 1);
    await post("workspace/archive", { ids: [linkedWorkspace.id] });
    await assert.rejects(fs.stat(externalRoot), { code: "ENOENT" });
    await openAgents();
    const [restoreResponse] = await Promise.all([
      page.waitForResponse(response => response.url().endsWith("/api/workspace/restore")),
      page.getByRole("button", { name: "Open original External source project task", exact: true }).click(),
    ]);
    assert.equal(restoreResponse.status(), 200, await restoreResponse.text());
    await page.waitForURL(new RegExp("ws=" + linkedWorkspace.id));
    await page.locator('.workspace-tab[data-kind="agent-session"][data-active="true"]').getByRole("tab", { name: "External source project task", exact: true }).waitFor();
    assert.equal((await post("workspaces/list", {})).find(workspace => workspace.id === linkedWorkspace.id).isArchived, false);
    await fs.stat(externalRoot);
    await openAgents();
    await page.getByRole("button", { name: "Unavailable external task", exact: true }).click();
    await details.getByRole("button", { name: "Import", exact: true }).click();
    const importDialog = page.getByRole("alertdialog", { name: "Import session into this workspace" });
    await importDialog.getByText(unavailablePath, { exact: false }).first().waitFor();
    await importDialog.getByRole("button", { name: "Import into this workspace", exact: true }).click();
    await page.locator('.workspace-tab[data-kind="agent-session"][data-active="true"]').getByRole("tab", { name: "Unavailable external task", exact: true }).waitFor();
    const currentA = await post("thread/get", { id: chatA.id });
    const currentB = await post("thread/get", { id: chatB.id });
    assert.deepEqual({ thread: currentA.thread, turns: currentA.turns, items: currentA.items }, { thread: originalA.thread, turns: originalA.turns, items: originalA.items });
    const { unread: originalUnread, ...originalThread } = originalB.thread;
    const { unread: currentUnread, ...currentThread } = currentB.thread;
    assert.deepEqual({ thread: currentThread, turns: currentB.turns, items: currentB.items }, { thread: originalThread, turns: originalB.turns, items: originalB.items });
    if (originalUnread === true) assert.notEqual(currentUnread, true);
    else assert.equal(currentUnread, originalUnread);
    assert.deepEqual(errors, []);
    console.log("PASS: project-scoped open and fake-agent fork, workspace wake and archive restore, split restoration from closed History after backend restart, raw transcript preview, linked-worktree ownership without duplicate projects, explicit unavailable-path import, and no unrelated chat mutation.");
  } finally {
    await preview.close();
    await browser?.close();
    await fs.rm(fakeHome, { recursive: true, force: true });
  }
}

smoke().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
