const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const net = require("node:net");
const path = require("node:path");
const { execFileSync, spawn } = require("node:child_process");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { setTimeout: delay } = require("node:timers/promises");

async function agentsClosed(agent) {
  const query = "$path = [Environment]::GetEnvironmentVariable('SOVIFF_TEST_AGENT'); Get-CimInstance Win32_Process -Filter \"Name='fakeagent.exe'\" | Where-Object { $_.ExecutablePath -and (Split-Path -Leaf (Split-Path $_.ExecutablePath)) -eq (Split-Path -Leaf (Split-Path $path)) } | ForEach-Object { \"$($_.ProcessId) $($_.ParentProcessId) $($_.CommandLine)\" }";
  let running = "";
  for (let i = 0; i < 10; i++) {
    running = execFileSync("powershell.exe", ["-NoProfile", "-Command", query], { env: { ...process.env, SOVIFF_TEST_AGENT: agent }, encoding: "utf8" }).trim();
    if (!running) return;
    await delay(1000);
  }
  console.error("Agent processes left after closing the app:\n" + running);
}

async function smoke() {
  assert.equal(process.platform, "win32", "Requires an interactive Windows test desktop");
  const desktop = path.resolve("apps/desktop");
  const binary = path.resolve(process.argv[2]);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "Soviff test Проект "));
  const repo = path.join(dir, "Project");
  const agent = path.join(dir, "fakeagent.exe");
  const scenario = path.join(dir, "scenario.jsonl");
  let app, browser;
  try {
    await fs.mkdir(repo);
    const git = (...args) => execFileSync("git", ["-C", repo, ...args]);
    git("init", "-q", "-b", "main");
    git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-q", "--allow-empty", "-m", "Fixture");
    execFileSync("go", ["build", "-o", agent, "./cmd/fakeagent"], { cwd: desktop });
    await fs.writeFile(scenario, [
      { op: "text_delta", text: "First live fragment." },
      { op: "approval", kind: "file_change", path: "approved.txt", write: true, always_ask: true, content: "ok", reason: "Write test file", after_accept: "Finished." },
    ].map((step) => JSON.stringify(step)).join("\n"));
    const server = net.createServer();
    await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    await new Promise((resolve) => server.close(resolve));
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(path|pathext|systemroot|windir|comspec|programfiles.*|temp|tmp|systemdrive|username|userdomain)$/i.test(k)));
    Object.assign(env, { USERPROFILE: dir, HOME: dir, APPDATA: dir, LOCALAPPDATA: dir, GIT_CONFIG_GLOBAL: "NUL",
      SOVIFF_WEBVIEW_DEBUG_PORT: String(port) });
    app = spawn(binary, [], { env, stdio: "inherit" });
    for (let i=0; i<100 && !browser; i++) {
      if (app.exitCode !== null) throw new Error("Desktop exited before WebView2 started");
      try { browser = await chromium.connectOverCDP("http://127.0.0.1:" + port, { timeout: 1000 }); }
      catch { await delay(250); }
    }
    assert.ok(browser, "WebView2 connection timed out");
    const ctx = browser.contexts()[0];
    const page = ctx.pages()[0] || await ctx.waitForEvent("page");
    await page.waitForURL(/wails\.localhost/);
    const api = (method, body = {}) => page.evaluate(async ({ method, body }) => {
      const response = await fetch("/api/" + method, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!response.ok) throw new Error(method + ": " + await response.text());
      return response.json();
    }, { method, body });
    assert.equal((await api("app/info")).os, "windows");
    await api("settings/set", {patch: {uiLanguage: "en", onboarding: {done: true}, generatedChatTitles: false, checkAgentCliUpdates: false}});
    await api("agent/configure", {agent: {providers: [{id:"fixture",kind:"fake",name:"Fixture", binary:agent, scenario,model:"fake-pro"}]}});
    const project = await api("project/add", {path:repo});
    const [ws] = await api("workspaces/list", {projectId:project.id});
    const thread = await api("chat/create", {workspaceId:ws.id,title:"WebView2 smoke",provider:"fixture",model:"fake-pro"});
    const route = "#screen=workspaces&ws=" + ws.id + "&tab=chat:" + thread.id;
    await page.evaluate((route) => { location.hash = route; }, route);
    await page.reload();
    const composer = page.locator("[data-native-chat-prompt-editor]:visible");
    await composer.fill("WebView2 event delivery");
    await composer.press("Enter");
    await page.getByText("First live fragment.", {exact:true}).waitFor();
    await page.getByRole("region", {name:"Approval request"}).getByRole("button", {name:/Allow/i}).first().click();
    await page.getByText("Finished.", {exact:true}).waitFor();
    assert.equal(await fs.readFile(path.join(repo, "approved.txt"), "utf8"), "ok");
    await page.reload();
    await page.getByText("Finished.", {exact:true}).waitFor();
    const cli = path.join(path.dirname(binary), "soviff.exe");
    const status = JSON.parse(execFileSync(cli,["status","--json"],{env,encoding:"utf8",timeout:10000}));
    assert.equal(status.ok,true);
    console.log("WebView2, named pipe, live chat, approval and reload passed");
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (app?.pid && app.exitCode === null) {
      const done = new Promise((resolve) => app.once("exit",resolve));
      app.kill();
      await done;
    }
    await agentsClosed(agent);
    await fs.rm(dir,{recursive:true,force:true,maxRetries:10,retryDelay:300});
  }
}

smoke().catch((err) => { console.error(err); process.exitCode = 1; });
