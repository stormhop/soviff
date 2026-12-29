const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const net = require("node:net");
const path = require("node:path");
const { execFileSync, spawn } = require("node:child_process");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { setTimeout: delay } = require("node:timers/promises");

const lockQuery = `
$ErrorActionPreference = "Stop"
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class Locks {
  [StructLayout(LayoutKind.Sequential)]
  public struct Unique { public int Id; public System.Runtime.InteropServices.ComTypes.FILETIME Started; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct Info {
    public Unique Process;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string App;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string Service;
    public int Type; public uint Status; public uint Session;
    [MarshalAs(UnmanagedType.Bool)] public bool Restartable;
  }
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)] static extern int RmStartSession(out uint handle, int flags, System.Text.StringBuilder key);
  [DllImport("rstrtmgr.dll")] static extern int RmEndSession(uint handle);
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)] static extern int RmRegisterResources(uint handle, uint files, string[] names, uint apps, IntPtr appList, uint services, IntPtr serviceList);
  [DllImport("rstrtmgr.dll")] static extern int RmGetList(uint handle, out uint needed, ref uint count, [In, Out] Info[] list, ref uint reasons);
  public static string Find(string path) {
    uint handle; var key = new System.Text.StringBuilder(64);
    int code = RmStartSession(out handle, 0, key);
    if (code != 0) return "session " + code;
    try {
      code = RmRegisterResources(handle, 1, new[] { path }, 0, IntPtr.Zero, 0, IntPtr.Zero);
      if (code != 0) return "register " + code;
      uint needed, count = 32, reasons = 0; var list = new Info[32];
      code = RmGetList(handle, out needed, ref count, list, ref reasons);
      var text = "code " + code + ", holders " + count;
      for (int i = 0; code == 0 && i < count; i++) text += "\\n" + list[i].Process.Id + " " + list[i].App;
      return text;
    } finally { RmEndSession(handle); }
  }
}
"@
$path = $env:SOVIFF_TEST_LOCKED
[Locks]::Find($path)
$folder = Split-Path -Leaf (Split-Path $path)
Get-CimInstance Win32_Process | Where-Object { $_.Name -like "fakeagent*" -or $_.Name -like "soviff*" -or ($_.CommandLine -and $_.CommandLine.Contains($folder) -and $_.ProcessId -ne $PID) } | ForEach-Object { "$($_.ProcessId) parent $($_.ParentProcessId) threads $($_.ThreadCount) $($_.Name) $($_.ExecutablePath) $($_.CommandLine)" }
(Get-Item -LiteralPath $path).Attributes
(Get-Acl -LiteralPath $path).Sddl
`;

async function removeFolder(dir) {
  try {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 300 });
  } catch (error) {
    if (error.path) {
      const script = path.join(os.tmpdir(), "soviff-locks-" + process.pid + ".ps1");
      await fs.writeFile(script, "\ufeff" + lockQuery);
      try {
        console.error(execFileSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script], { env: { ...process.env, SOVIFF_TEST_LOCKED: error.path }, encoding: "utf8" }));
      } catch (failure) {
        console.error(failure.stdout, failure.stderr);
      }
      await fs.rm(script, { force: true });
    }
    throw error;
  }
}

async function smoke() {
  assert.equal(process.platform, "win32", "Requires an interactive Windows test desktop");
  const desktop = path.resolve("apps/desktop");
  const binary = path.resolve(process.argv[2]);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "Soviff test Проект "));
  const repo = path.join(dir, "Project");
  const agent = path.join(dir, "fakeagent.exe");
  const scenario = path.join(dir, "scenario.jsonl");
  let app, browser, failure;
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
    const composer = page.locator("[data-native-chat-prompt-editor][contenteditable=true]:not([data-parked] *, .chat-layer[inert] *):visible");
    await composer.waitFor();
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
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (app?.pid && app.exitCode === null) {
      const done = new Promise((resolve) => app.once("exit",resolve));
      app.kill();
      await done;
    }
    try {
      await removeFolder(dir);
    } catch (error) {
      if (!failure) throw error;
      console.error("Could not remove the test folder", error);
    }
  }
}

smoke().catch((err) => { console.error(err); process.exitCode = 1; });
