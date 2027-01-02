const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const { buildFixture } = require("./lib/temp-preview.cjs");
const os = require("node:os");
const path = require("node:path");
const { spawn, execFileSync } = require("node:child_process");
const { once } = require("node:events");
const playwright = require(process.env.PLAYWRIGHT_MODULE || "playwright");

(async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "soviff-status-"));
  const state = path.join(dir, "state");
  await fs.mkdir(state);
  const repo = path.join(dir, "Workspace");
  await fs.mkdir(repo);
  execFileSync("git", ["init", "-q", repo]);
  const desktop = path.resolve("apps/desktop");
  const binary = path.join(dir, "preview");
  buildFixture("preview", binary, desktop);
  const fake = path.join(dir, "fixture-codex");
  await fs.mkdir(path.join(dir, "codex"));
  await fs.writeFile(path.join(dir, "codex", "fixture-login"), "ok");
  const fixture = JSON.parse(
    await fs.readFile(
      path.join(
        desktop,
        "internal/provider/testdata/codex/rate-limits-example.json",
      ),
    ),
  );
  await fs.writeFile(
    fake,
    `#!${process.execPath}
const fs=require("node:fs");
const path=require("node:path");
const redeemed=path.join(process.env.CODEX_HOME,"fixture-reset");
const systemAccount=process.env.CODEX_HOME.endsWith("/codex");
if(process.argv[2]==="login"&&process.argv[3]==="status"){
  const signed=fs.existsSync(require("node:path").join(process.env.CODEX_HOME,"fixture-login"));
  console.log(signed?"Logged in":"Not logged in");
  process.exit(signed?0:1);
}
if(process.argv[2]==="login"){
  console.log("https://auth.openai.com/oauth/authorize?state=fixture");
  setInterval(()=>{
    if(fs.existsSync(${JSON.stringify(path.join(dir, "complete-codex-login"))})){
      fs.writeFileSync(path.join(process.env.CODEX_HOME,"fixture-login"),"ok");
      process.exit(0);
    }
  },50);
} else {
const limits=${JSON.stringify(fixture)};
for(const window of [limits.rateLimits.primary,limits.rateLimits.secondary])window.resetsAt=Math.round(Date.now()/1000)+10080;
const send = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
require("node:readline").createInterface({input:process.stdin}).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  const used=fs.existsSync(redeemed);
  if(method==="turn/start"&&fs.existsSync(path.join(process.env.CODEX_HOME,"fixture-drop-reset-result"))){
    return send({id,error:{code:-32000,message:"Codex usage limit reached. Resets at "+new Date(Date.now()+3600000).toISOString()}});
  }
  if (method==="account/rateLimitResetCredit/consume") {
    require("node:assert/strict").equal(params.creditId,systemAccount?undefined:"fixture-credit");
    require("node:assert/strict").match(params.idempotencyKey,/^[0-9a-f-]{36}$/);
    if (used) {
      require("node:assert/strict").equal(params.idempotencyKey,fs.readFileSync(redeemed,"utf8"));
      return send({id,result:{outcome:"alreadyRedeemed"}});
    }
    fs.writeFileSync(redeemed,params.idempotencyKey);
    if (fs.existsSync(path.join(process.env.CODEX_HOME,"fixture-drop-reset-result"))) process.exit(1);
    return send({id,result:{outcome:"reset"}});
  }
  const current=JSON.parse(JSON.stringify(limits));
  if(used) for(const window of [current.rateLimits.primary,current.rateLimits.secondary]) window.usedPercent=0;
  current.rateLimitResetCredits={
    availableCount:used?0:1,
    credits:systemAccount?null:used?[]:[{id:"fixture-credit",status:"available",title:"Full reset",expiresAt:Math.floor(Date.now()/3600000)*3600+86400}],
  };
  const results = {
    "account/rateLimits/read": current,
    "account/read": {account:{type:"chatgpt",email:(process.env.CODEX_HOME.endsWith("/codex")?"system":"saved")+"@codex.example.test",planType:"pro",workspaceName:"Dev Workspace",internalToken:"fixture-secret"}},
    "thread/start": {thread:{id:"fixture-codex-thread"}},
  };
  send({ id, result: results[method] ?? {} });
});
}
`,
    { mode: 0o700 },
  );
  const claude = path.join(dir, "fixture-claude");
  await fs.writeFile(claude, `#!${process.execPath}
const fs=require("node:fs"),file=require("node:path").join(process.env.CLAUDE_CONFIG_DIR,"fixture-login");
const command=process.argv.slice(2).join(" ");
if(command==="auth status --json"){
  const loggedIn=fs.existsSync(file);
  console.log(JSON.stringify({loggedIn,email:"saved@claude.example.test",orgName:"Test Organization",subscriptionType:"max",authMethod:"claude.ai",token:"fixture-secret"}));
  process.exit(loggedIn?0:1);
}
if(command==="auth login --claudeai"){
  if(process.env.BROWSER){
    require("node:child_process").execFileSync(process.env.BROWSER,["https://claude.ai/oauth/authorize?redirect_uri=http%3A%2F%2Flocalhost%3A40123%2Fcallback"]);
  }
  setInterval(()=>{
    if(fs.existsSync(${JSON.stringify(path.join(dir, "complete-claude-login"))})){
      fs.writeFileSync(file,"ok");
      process.exit(0);
    }
  },50);
} else
process.exit(1);
`, { mode: 0o700 });
  const antigravity = path.join(dir, "fixture-agy");
  await fs.writeFile(antigravity, `#!${process.execPath}
const fs=require("node:fs"),path=require("node:path"),readline=require("node:readline");
const file=path.join(process.env.GEMINI_HOME||path.join(process.env.HOME,".gemini"),"antigravity-cli","antigravity-oauth-token");
const launchSettings=process.argv[2]==="--settings"?JSON.parse(process.argv.splice(2,2)[1]):null;
const command=process.argv.slice(2).join(" ");
if(command==="usage --json"){
  if(!fs.existsSync(file)){
    console.error("Sign in required");
    process.exit(1);
  }
  console.log(JSON.stringify({groups:[{name:"Gemini",buckets:[{name:"Weekly",window:"weekly",remaining_fraction:0.65}]}]}));
  process.exit(0);
}
const input=readline.createInterface({input:process.stdin});
if(command==="acp --login"){
  console.log("https://accounts.google.com/o/oauth2/v2/auth?redirect_uri=https%3A%2F%2Fantigravity.google%2Foauth-callback&response_type=code&state=fixture");
  input.once("line",code=>{
    if(code!=="fixture-code")process.exit(1);
    const tokenDir=path.join(process.env.GEMINI_HOME,"antigravity-cli");
    fs.mkdirSync(tokenDir,{recursive:true});
    const claims=Buffer.from(JSON.stringify({iss:"https://accounts.google.com",sub:"fixture-agy",email_verified:true,email:"saved@antigravity.example.test"})).toString("base64url");
    fs.writeFileSync(path.join(tokenDir,"antigravity-oauth-token"),JSON.stringify({token:{id_token:"header."+claims+".sig",access_token:"fixture-secret"}}));
    process.exit(0);
  });
}else if(process.argv[2]==="acp"){
  input.on("line",line=>{
    const request=JSON.parse(line);
    const base={jsonrpc:"2.0",id:request.id};
    if(request.method==="initialize"){
      console.log(JSON.stringify({...base,result:{protocolVersion:1,agentCapabilities:{sessionCapabilities:{list:{}}},authMethods:[]}}));
    }else if(request.method==="session/list"){
      console.log(JSON.stringify(fs.existsSync(file)?{...base,result:{sessions:[]}}:{...base,error:{code:-32000,message:"Authentication required"}}));
    }else if(request.method==="session/new"){
      require("node:assert/strict").deepEqual(launchSettings?.trustedWorkspaces,[request.params.cwd]);
      console.log(JSON.stringify({...base,result:{sessionId:"fixture-agy"}}));
    }else if(request.method==="session/prompt"){
      console.log(JSON.stringify({jsonrpc:"2.0",method:"session/update",params:{sessionId:"fixture-agy",update:{sessionUpdate:"agent_message_chunk",content:{type:"text",text:"Workspace reviewed by Antigravity"}}}}));
      console.log(JSON.stringify({...base,result:{stopReason:"end_turn"}}));
    }
  });
}else process.exit(1);
`, { mode: 0o700 });
  await fs.writeFile(
    path.join(state, "agent-providers.json"),
    JSON.stringify([
      { id: "codex", name: "Codex", kind: "codex", binary: fake },
      { id: "claude", name: "Claude", kind: "claude", binary: claude },
      { id: "antigravity", name: "Antigravity", kind: "acp", binary: antigravity, args: ["acp"] },
    ]),
  );
  const port = 18500 + Math.floor(Math.random() * 800);
  const url = "http://127.0.0.1:" + port;
  const startPreview = () => spawn(
    binary,
    ["-listen", "127.0.0.1:" + port, "-state", state],
    {
      cwd: desktop,
      env: {
        ...process.env,
        HOME: dir,
        GEMINI_HOME: path.join(dir, ".gemini"),
        AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "true",
        CODEX_HOME: path.join(dir, "codex"),
        CLAUDE_CONFIG_DIR: path.join(dir, "claude"),
      },
      stdio: "ignore",
    },
  );
  let preview = startPreview();
  async function waitForPreview() {
    for (let i = 0; i < 100; i++) {
      try {
        if ((await fetch(url)).ok) return;
      } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error("Soviff preview did not start");
  }
  let browser;
  try {
    await waitForPreview();
    browser = await playwright[process.env.REVIEW_BROWSER || "chromium"].launch({
      executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
    });
    const page = await browser.newPage({ locale: "en-US" });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const post = async (route, data) => {
      const res = await page.request.post(url + "/api/" + route, { data });
      assert.ok(res.ok(), await res.text());
      return res.json();
    };
    const project = await post("project/add", { path: repo });
    const workspaces = await post("workspaces/list", { projectId: project.id });
    const ws = workspaces[0].id;
    const terminal = await post("pty/open", {
      workspaceId: ws,
      id: "resource-check",
      title: "Build shell",
    });
    assert.ok(terminal.pid > 0);
    const resources = await post("resources/read", {});
    assert.ok(
      resources.processes.some(
        (p) =>
          p.pid === terminal.pid && p.workspace === ws && p.kind === "Terminal" && p.title === "Build shell",
      ),
    );
    assert.ok(resources.totalMemory > 0);
    await post("settings/set", { patch: { keepComputerAwake: "on", uiLanguage: "en" } });
    assert.ok(
      execFileSync("/usr/bin/pmset", ["-g", "assertions"], {
        encoding: "utf8",
      }).includes("Soviff Keep awake"),
    );
    await post("settings/set", { patch: { keepComputerAwake: "off" } });
    let updated = 0;
    await page.route("**/api/agent/cli-updates", (route) =>
      route.fulfill({ json: updated ? [] : [{ agent: "codex", kind: "codex", name: "Codex CLI", installed: "0.130.0", latest: "0.131.0", runnable: true, command: "" }] }));
    await page.route("**/api/agent/cli-update", (route) => {
      assert.equal(route.request().postDataJSON().provider, "codex");
      updated++;
      return route.fulfill({ json: true });
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await post("settings/set", { patch: { hiddenStatusSegments: [] } });
    await page.goto(url + "/#screen=workspaces&ws=" + ws);
    const statusBar = page.getByLabel("Status bar", { exact: true });
    await page.locator("[data-workspace-layout]").first().waitFor();
    await statusBar.waitFor();
    await statusBar.getByRole("button", { name: "Usage", exact: true }).waitFor();
    await page.locator(".workspace-header .workspace-usage").waitFor({ state: "detached" });
    assert.equal(await statusBar.locator(".resource-details-toggle").count(), 0);
    await statusBar.waitFor();
    await page.evaluate(() => localStorage.setItem("soviff-status-bar-hidden", "true"));
    await page.reload();
    await statusBar.waitFor();
    assert.equal(await page.getByRole("button", { name: /status bar/i }).count(), 0);
    await statusBar.waitFor();
    const awake = statusBar.getByRole("button", { name: /^Keep computer awake:/ });
    const resourceManager = statusBar.getByRole("button", { name: "Resource Manager", exact: true });
    const ports = statusBar.getByRole("button", { name: /^Ports, \d+ workspace ports?$/ });
    await resourceManager.getByText("1", { exact: true }).waitFor();
    assert.equal(await awake.textContent(), "");
    assert.equal(await statusBar.getByText(/CPU|0 working/).count(), 0);
    const positions = await Promise.all([awake, resourceManager, ports].map((item) => item.boundingBox()));
    assert.ok(positions[0].x < positions[1].x && positions[1].x < positions[2].x);
    const footer = await statusBar.boundingBox();
    assert.equal(footer.height, 32);
    assert.equal(footer.y + footer.height, page.viewportSize().height);
    assert.equal(await statusBar.evaluate(el => getComputedStyle(el).borderTopWidth), "0px");
    for (const button of positions) {
      assert.equal(button.height, 24);
      assert.equal(button.y, footer.y + 4);
    }
    await resourceManager.hover();
    await page.getByRole("tooltip").getByText(/CPU/).waitFor();
    await resourceManager.press("Enter");
    const resourcePanel = page.getByRole("dialog", { name: "Resource Manager" });
    const keyboardTab = resourcePanel.getByRole("tab", { name: "Resources" });
    await keyboardTab.and(resourcePanel.locator(":focus-visible")).waitFor();
    await page.keyboard.press("ArrowRight");
    await resourcePanel.getByRole("tab", { name: "PTY", selected: true }).waitFor();
    assert.equal(await resourcePanel.getByRole("tab", { name: "PTY" }).evaluate((element) => getComputedStyle(element).outlineStyle), "solid");
    const assertNoTabRing = async (item) => {
      assert.deepEqual(await item.evaluate((element) => {
        const style = getComputedStyle(element);
        return [style.outlineStyle, style.boxShadow];
      }), ["none", "none"]);
    };
    await keyboardTab.click();
    await assertNoTabRing(keyboardTab);
    await resourcePanel.getByRole("tab", { name: "PTY" }).click();
    await assertNoTabRing(resourcePanel.getByRole("tab", { name: "PTY" }));
    await page.keyboard.press("ArrowLeft");
    await resourcePanel.getByRole("tab", { name: "Resources", selected: true }).waitFor();
    await page.keyboard.press("Escape");
    await resourcePanel.waitFor({ state: "hidden" });
    await resourceManager.and(statusBar.locator(":focus")).waitFor();
    await awake.click();
    const awakeMenu = page.getByRole("menu", { name: "Keep computer awake" });
    await awakeMenu.getByRole("menuitemradio", { name: /^Off/, checked: true }).waitFor();
    await awakeMenu.getByRole("menuitemradio", { name: /^While agents work/ }).click();
    await statusBar.getByRole("button", { name: "Keep computer awake: Idle" }).waitFor();
    await awake.click();
    await awakeMenu.getByRole("menuitemradio", { name: /^While agents work/, checked: true }).waitFor();
    await awakeMenu.getByRole("menuitemradio", { name: /^Off/ }).click();

    const cliPill = page.getByRole("button", { name: "1 update", exact: true });
    await page.setViewportSize({ width: 190, height: 720 });
    const strip = statusBar.locator(".shell-status-scroll");
    const pillBounds = await cliPill.boundingBox();
    assert.ok(pillBounds.x + pillBounds.width <= 190);
    assert.ok(await strip.evaluate((element) => element.scrollWidth > element.clientWidth));
    await strip.hover();
    await page.mouse.wheel(0, 100);
    await page.waitForFunction(() => document.querySelector(".shell-status-scroll").scrollLeft > 0);
    await page.setViewportSize({ width: 1440, height: 900 });
    await cliPill.click();
    const cliPanel = page.getByRole("dialog", { name: "Agent updates" });
    await cliPanel.getByText("0.130.0 → 0.131.0").waitFor();
    await cliPanel.getByRole("button", { name: "Update, Codex" }).click();
    await page.getByText("Codex updated to 0.131.0").waitFor();
    await cliPill.waitFor({ state: "detached" });
    assert.equal(updated, 1);
    await page.unroute("**/api/agent/cli-update");
    await page.unroute("**/api/agent/cli-updates");
    const manual = "npm install -g @openai/codex@latest";
    await page.route("**/api/agent/cli-updates", (route) =>
      route.fulfill({ json: [{ agent: "codex", kind: "codex", name: "Codex CLI", installed: "0.130.0", latest: "0.131.0", runnable: false, command: manual }] }));
    await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text) => { window.copiedCommand = text; } } }));
    await page.reload();
    await cliPill.click();
    await cliPanel.getByRole("button", { name: "Copy, Codex" }).click();
    await page.getByText("Command copied").waitFor();
    assert.equal(await page.evaluate(() => window.copiedCommand), manual);
    await page.unroute("**/api/agent/cli-updates");
    await page.route("**/api/agent/cli-updates", (route) => route.fulfill({ json: [] }));
    await page.reload();
    await statusBar.waitFor();
    await page.mouse.move(0, 0);
    const shots = path.resolve(process.env.REVIEW_SCREENSHOTS || "reports/control-plane/shots/stage-11");
    await fs.mkdir(shots, { recursive: true });
    const assertTabUnderline = async (item, selected) => {
      const underline = await item.evaluate((element) => {
        const style = getComputedStyle(element, "::after");
        return { display: style.display, height: style.height, bottom: style.bottom, opacity: style.opacity };
      });
      if (selected) {
        assert.deepEqual(underline, { display: "block", height: "2px", bottom: "-1px", opacity: "1" });
      } else {
        assert.equal(underline.display, "none");
      }
    };
    for (const theme of ["dark", "light"])
      for (const [width, height] of [
        [1440, 900],
        [1180, 800],
      ]) {
        await page.setViewportSize({ width, height });
        await post("settings/set", {
          patch: { themeMode: theme, hiddenStatusSegments: [] },
        });
        await page.goto(url + "/#screen=workspaces&ws=" + ws);
        const footer = page.getByLabel("Status bar", { exact: true });
        await resourceManager.getByText("1", { exact: true }).waitFor();
        await footer.getByRole("button", {name:"Usage", exact:true}).waitFor();
        assert.equal(await footer.getByLabel("Claude usage").count(),0);
        const shot = (label) =>
          page.screenshot({
            animations: "disabled",
            path: path.join(shots, `${theme}-${width}-${label}.png`),
          });
        await shot("status");
        for (const [label, file] of [
          ["Resource Manager", "resources"],
          ["Usage", "usage"],
          [/^Keep computer awake:/, "awake"],
          [/^Ports, \d+ workspace ports?$/, "ports"],
        ]) {
          await footer
            .getByRole("button", { name: label, exact: typeof label === "string" })
            .click();
          if (file === "awake") {
            await awakeMenu.waitFor();
          } else {
            const popover = page.getByRole(label==="Usage" ? "menu" : "dialog", typeof label === "string" ? { name: label } : {}).first();
            await popover.waitFor();
            if (file === "resources") {
              const resourcesTab = popover.getByRole("tab", { name: "Resources" });
              const ptyTab = popover.getByRole("tab", { name: "PTY" });
              await resourcesTab.waitFor();
              assert.equal(await resourcesTab.getAttribute("aria-selected"), "true");
              assert.equal(await popover.locator('[role="tab"]:focus').count(), 0);
              await assertTabUnderline(resourcesTab, true);
              await assertTabUnderline(ptyTab, false);
              await popover.getByRole("button", { name: "Memory", pressed: true }).waitFor();
              await popover.getByText("Other terminals", { exact: true }).waitFor();
              const workspaceGroup = popover.getByRole("region", { name: workspaces[0].branch || workspaces[0].displayName, exact: true });
              await workspaceGroup.getByRole("button", { name: "Build shell", exact: true }).waitFor();
              if (theme === "dark" && width === 1440) {
                await popover.getByRole("button", { name: "CPU", exact: true }).click();
                await popover.getByRole("button", { name: "CPU", pressed: true }).waitFor();
                const group = workspaceGroup.getByRole("button", { expanded: true }).first();
                await group.click();
                await workspaceGroup.getByRole("button", { name: "Build shell", exact: true }).waitFor({ state: "hidden" });
                await workspaceGroup.getByRole("button", { expanded: false }).click();
                await ptyTab.click();
                await popover.getByRole("tabpanel", { name: "PTY" }).getByRole("button", { name: "Build shell" }).waitFor();
                await assertNoTabRing(ptyTab);
                await assertTabUnderline(ptyTab, true);
                await assertTabUnderline(resourcesTab, false);
                const refresh = popover.getByRole("button", { name: "Refresh", exact: true });
                const refreshed = Promise.all(["/api/resources/read", "/api/pty/list"].map((suffix) =>
                  page.waitForResponse((response) => response.url().endsWith(suffix) && response.ok()),
                ));
                await refresh.click();
                await refresh.locator("svg.animate-spin").waitFor();
                assert.equal(await refresh.getAttribute("aria-busy"), "true");
                await refreshed;
                await refresh.locator("svg.animate-spin").waitFor({ state: "detached" });
                assert.equal(await refresh.getAttribute("aria-busy"), "false");
                await shot("pty");
                await popover.getByRole("tab", { name: "Resources" }).click();
                await popover.getByRole("button", { name: "Memory", exact: true }).click();
                await popover.getByRole("button", { name: "Scan", exact: true }).click();
                await popover.getByRole("status").filter({ hasText: /\d+ (KB|MB|GB)/ }).waitFor();
              }
            }
          }
          await shot(file);
          await page.keyboard.press("Escape");
        }
      }
    await page.getByRole("button", { name: "Usage", exact: true }).click();
    await page.getByRole("menuitem", { name: "Status bar settings" }).click();
    const previewBar = page.locator(".settings-dialog #status-bar");
    await page.waitForFunction(() => {
      const row = document.querySelector(".settings-dialog #status-bar");
      const pane = row?.closest(".set-inner")?.parentElement;
      if (!pane) return false;
      const top = row.getBoundingClientRect().top;
      const viewport = pane.getBoundingClientRect();
      return top >= viewport.top - 1 && top < viewport.bottom;
    });
    assert.equal(await previewBar.evaluate(el => el.classList.contains("setting-revealed")), false);
    await previewBar.locator(".usage-preview .usage-footer-meter").first().waitFor();
    const toggle = page.getByRole("switch", {
      name: "Resource Manager",
      exact: true,
    });
    await toggle.click();
    await page
      .getByLabel("Status bar")
      .getByRole("button", { name: "Resource Manager" })
      .waitFor({ state: "detached" });
    await toggle.click();
    await page.goto(url + "/#screen=settings&sec=accounts");
    await page.locator("section#codex").getByText("system@codex.example.test", { exact: true }).waitFor();
    for (const [provider, name, directory] of [
      ["codex", "Codex", "codex-homes"],
      ["claude", "Claude", "claude-profiles"],
    ]) {
      const section = page.locator(`section#${provider}`);
      await post("settings/set", {patch:{uiLanguage:"ru",themeMode:"dark"}});
      await page.reload();
      if (provider === "claude") {
        await section.evaluate((element) => element.scrollIntoView({ block: "start" }));
        const trigger = section.getByRole("button", { name: "Способы входа" }).first();
        await trigger.click();
        const option = page.getByRole("menuitem", { name: "Скопировать ссылку для входа" });
        await option.waitFor();
        const box = await section.boundingBox();
        const menu = await page.getByRole("menu").boundingBox();
        const top = Math.max(0, Math.min(box.y, menu.y));
        const bottom = Math.min(page.viewportSize().height, Math.max(menu.y + menu.height + 16, box.y + 270));
        await page.screenshot({
          path: path.join(shots, "claude-account-options-ru.png"),
          animations: "disabled",
          clip: { x: box.x, y: top, width: box.width, height: bottom - top },
        });
        await page.keyboard.press("Escape");
      } else {
        const addButton = section.getByRole("button", { name: "Добавить учётную запись" });
        await addButton.click();
        await section.getByText(/^https:\/\/auth.openai.com/).waitFor();
        await section.screenshot({path:path.join(shots,"codex-account-login-ru.png"),animations:"disabled"});
        const cancel = section.getByRole("button", { name: "Отмена", exact: true });
        await cancel.click();
        await cancel.waitFor({ state: "hidden" });
      }
      await post("settings/set", {patch:{uiLanguage:"en",themeMode:"light"}});
      await page.reload();
      const add = section.getByRole("button", { name: "Add account", exact: true });
      if (provider === "claude") {
        await section.getByRole("button", { name: "Sign-in options" }).first().click();
        await page.getByRole("menuitem", { name: "Copy sign-in link instead" }).click();
        await section.getByText(/^https:\/\/claude.ai\/oauth/).waitFor();
        const cancel = section.getByRole("button", { name: "Cancel", exact: true });
        await cancel.click();
        await cancel.waitFor({ state: "hidden" });
        assert.equal((await post("accounts/manage", {})).accounts.some(a => a.provider === "claude"), false);
      }
      await add.click();
      await section.getByRole("button", { name: "Cancel", exact: true }).waitFor();
      if (provider === "codex") {
        await section.getByRole("button", { name: "Copy link" }).waitFor();
        await section.getByRole("button", { name: "Open", exact: true }).waitFor();
        await page.reload();
        await section.getByRole("button", { name: "Cancel", exact: true }).waitFor();
      }
      await fs.writeFile(path.join(dir, `complete-${provider}-login`), "");
      await section.getByText(`saved@${provider}.example.test`, { exact: true }).first().waitFor();
      const roster = await post("accounts/manage", {});
      const id = roster.accounts.find((account) => account.provider === provider).id;
      assert.equal(roster.active[provider] || "", provider === "codex" ? id : "");
      assert.equal(await fs.readFile(path.join(state, directory, id, "fixture-login"), "utf8"), "ok");
      const health = await post("accounts/manage", { provider, id, action: "check" });
      assert.equal(health.identity.email, `saved@${provider}.example.test`);
      assert.ok(!JSON.stringify(health).includes("fixture-secret"));
      if (provider === "claude") {
        await section.getByRole("button", { name: `saved@${provider}.example.test`, exact: true }).click();
        await section.locator(`[id="${id}"]`).getByText("Active", { exact: true }).waitFor();
      }
      await section.locator(`[id="${id}"]`).getByRole("button", { name: "Rename account" }).click();
      const rename = page.getByRole("dialog", { name: "Rename account" });
      await rename.getByLabel("Account name").fill(`${name} Staging`);
      await rename.getByRole("button", { name: "Save" }).click();
      await section.getByText(`${name} Staging`, { exact: true }).waitFor();
    }
    const legacy = await post("accounts/manage", { provider: "antigravity", action: "add", name: "Antigravity Staging" });
    const agyAccount = legacy.accounts.find(a => a.provider === "antigravity");
    await fs.writeFile(path.join(state, "antigravity-homes", agyAccount.id, "fixture-login"), "ok");
    const fixtureTokenDir = path.join(state, "antigravity-homes", agyAccount.id, ".gemini", "antigravity-cli");
    await fs.mkdir(fixtureTokenDir, { recursive: true });
    const claims = Buffer.from(JSON.stringify({ iss: "https://accounts.google.com", sub: "fixture-agy", email_verified: true, email: "saved@antigravity.example.test" })).toString("base64url");
    await fs.writeFile(path.join(fixtureTokenDir, "antigravity-oauth-token"), JSON.stringify({ token: { id_token: "fixture." + claims + ".sig", access_token: "fixture-secret" } }));
    await post("accounts/manage", { provider: "antigravity", action: "select", id: agyAccount.id });
    await post("usage/read", { provider: "antigravity", action: "refresh" });
    await page.setViewportSize({ width: 1440, height: 1710 });
    await page.getByRole("heading", { name: "AI Provider Accounts", level: 1 }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(shots, "light-1440-accounts.png"), animations: "disabled" });
    await post("settings/set", { patch: { themeMode: "dark", darkTheme: "catppuccin-mocha" } });
    await page.locator('html[data-theme="catppuccin-mocha"]').waitFor();
    await page.screenshot({ path: path.join(shots, "dark-1440-accounts.png"), animations: "disabled" });
    await page.locator("section#claude").getByRole("button", { name: "Remove account" }).click();
    await page.getByRole("dialog", { name: /^Remove .+ from Soviff\?$/ }).getByRole("button", { name: "Remove", exact: true }).click();
    await page.getByText("Claude Staging", { exact: true }).waitFor({ state: "detached" });
    const savedAccounts = await post("accounts/manage", {});
    assert.equal(savedAccounts.accounts.length, 2);
    assert.equal(savedAccounts.active.claude, undefined);
    await post("resources/end", {
      id: terminal.id,
      offset: terminal.pid,
      action: "Terminal",
    });
    await post("settings/set", { patch: { hiddenStatusSegments: ["codex", "claude", "blame"], usageRemaining: true } });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(url + "/#screen=workspaces&ws=" + ws);
    await page.reload();
    const usageTrigger = statusBar.getByRole("button", { name: "Usage", exact: true });
    const antigravityChip = usageTrigger.locator('[data-provider="antigravity"]');
    await antigravityChip.waitFor();
    await antigravityChip.getByText("65%", { exact: true }).waitFor();
    assert.equal(await usageTrigger.locator("[data-quota]").count(), 1);
    const usageReads = [];
    const trackUsage = (request) => {
      if (request.url().endsWith("/api/usage/read")) usageReads.push(request.postDataJSON());
    };
    page.on("request", trackUsage);
    await usageTrigger.click();
    const usageMenu = page.getByRole("menu", { name: "Usage", exact: true });
    const display = usageMenu.getByRole("menuitem", { name: "Switch quota display" });
    const usageSave = () => page.waitForResponse((response) =>
      response.url().endsWith("/api/settings/set") && response.ok(),
    );
    await Promise.all([
      usageSave(),
      display.click(),
    ]);
    await usageTrigger.getByText("35%", { exact: true }).waitFor();
    assert.equal((await post("settings/get", {})).usageRemaining, false);
    await Promise.all([
      usageSave(),
      display.click(),
    ]);
    await usageTrigger.getByText("65%", { exact: true }).waitFor();
    assert.equal((await post("settings/get", {})).usageRemaining, true);
    await page.keyboard.press("Escape");
    await usageMenu.waitFor({ state: "hidden" });
    assert.deepEqual(usageReads, []);
    await usageTrigger.click();
    const refresh = usageMenu.getByRole("menuitem", { name: "Refresh rate limits" });
    const refreshed = page.waitForResponse((response) =>
      response.url().endsWith("/api/usage/read") && response.request().postDataJSON().action === "refresh"
    );
    await refresh.click();
    assert.ok((await refreshed).ok());
    page.off("request", trackUsage);
    assert.deepEqual(usageReads, [{ provider: "antigravity", action: "refresh" }]);
    await page.keyboard.press("Escape");
    await usageMenu.waitFor({ state: "hidden" });
    await usageTrigger.click();
    await usageMenu.getByRole("menuitem", { name: "Antigravity usage", exact: true }).press("ArrowRight");
    const usageDetails = page.getByRole("menu", { name: "Antigravity usage", exact: true });
    await usageDetails.getByRole("meter", { name: "Gemini · Weekly" }).waitFor();
    const disabledUsage = usageSave();
    await usageDetails.getByRole("menuitem", { name: "Disable usage" }).click();
    assert.deepEqual((await (await disabledUsage).json()).hiddenStatusSegments, ["codex", "claude", "blame", "antigravity"]);
    await antigravityChip.waitFor({ state: "detached" });
    await page.reload();
    await statusBar.and(page.locator('[aria-keyshortcuts="Shift+F10"]')).waitFor();
    await usageTrigger.getByText("Limits", { exact: true }).waitFor();
    await statusBar.click({ button: "right", position: { x: 16, y: 12 } });
    const visibilityMenu = page.getByRole("menu", { name: "Status bar usage" });
    const antigravityToggle = (checked) =>
      visibilityMenu.getByRole("menuitemcheckbox", { name: "Antigravity Usage", checked });
    await antigravityToggle(false).waitFor();
    await page.screenshot({ path: path.join(shots, "status-bar-usage-menu.png"), animations: "disabled" });
    await page.keyboard.press("Escape");
    await usageTrigger.click();
    const enableAntigravity = usageMenu.getByRole("menuitem", { name: "Enable Antigravity usage" });
    await enableAntigravity.waitFor();
    await page.screenshot({ path: path.join(shots, "enable-antigravity-usage.png"), animations: "disabled" });
    const enabledUsage = usageSave();
    await enableAntigravity.click();
    assert.deepEqual((await (await enabledUsage).json()).hiddenStatusSegments, ["codex", "claude", "blame"]);
    await antigravityChip.waitFor();
    await page.reload();
    await antigravityChip.waitFor();
    await post("settings/set", { patch: { hiddenStatusSegments: ["antigravity"] } });
    await page.reload();
    await usageTrigger.locator('[data-provider="codex"]').waitFor();
    const codexAccount = (await post("accounts/manage", {})).active.codex;
    const resetFile = path.join(state, "codex-homes", codexAccount, "fixture-reset");
    const codexUsage = await post("usage/read", { provider: "codex", action: "refresh" });
    assert.equal(codexUsage.account, codexAccount);
    assert.equal(codexUsage.resetCredits.availableCount, 1);
    const codexQuota = usageTrigger.locator('[data-quota="codex"]');
    await codexQuota.getByText("16%", { exact: true }).waitFor();
    await usageTrigger.click();
    await usageMenu.getByRole("menuitem", { name: "Codex usage", exact: true }).press("ArrowRight");
    const codexDetails = page.getByRole("menu").and(page.locator('[aria-label="Codex usage details"]'));
    await codexDetails.getByRole("button", { name: "Pin Weekly in the status bar" }).click();
    await codexQuota.getByText("88%", { exact: true }).waitFor();
    await codexDetails.press("ArrowLeft");
    await codexDetails.waitFor({ state: "hidden" });
    await page.keyboard.press("Escape");
    await usageMenu.waitFor({ state: "hidden" });
    await page.reload();
    await codexQuota.getByText("88%", { exact: true }).waitFor();
    await usageTrigger.click();
    await usageMenu.getByRole("menuitem", { name: "Codex usage", exact: true }).press("ArrowRight");
    await codexDetails.getByRole("button", { name: "Show the lowest remaining limit", pressed: true }).press("Enter");
    await codexQuota.getByText("16%", { exact: true }).waitFor();
    await codexDetails.press("ArrowLeft");
    await codexDetails.waitFor({ state: "hidden" });
    await page.keyboard.press("Escape");
    await usageMenu.waitFor({ state: "hidden" });
    const wrongAccountReset = await page.request.post(url + "/api/usage/reset", {
      data: {
        provider: "codex",
        usageReset: { account: "", creditId: "fixture-credit", availableCount: 1, idempotencyKey: require("node:crypto").randomUUID() },
      },
    });
    assert.ok(!wrongAccountReset.ok());
    assert.match(await wrongAccountReset.text(), /active Codex account changed/);
    const resetItem = codexDetails.getByRole("menuitem", { name: "Apply reset", exact: true });
    const openCodexUsage = async () => {
      await usageTrigger.click();
      await usageMenu.getByRole("menuitem", { name: "Codex usage", exact: true }).press("ArrowRight");
    };
    await usageTrigger.locator('[data-provider="codex"]').hover();
    const hoverDetails = page.locator('[data-slot="hover-card-content"][aria-label="Codex usage details"]');
    await page.waitForTimeout(350);
    assert.equal(await hoverDetails.count(), 0);
    assert.equal(await usageTrigger.locator('[data-provider="codex"] .usage-footer-meter').count(), 1);
    await openCodexUsage();
    await resetItem.waitFor();
    assert.equal(await hoverDetails.count(), 0);
    assert.equal(await codexDetails.getByRole("meter").count(), 2);
    await codexDetails.getByText("1 rate-limit reset available", { exact: true }).waitFor();
    await codexDetails.getByText(/^Reset expires in /).waitFor();
    await page.screenshot({ path: path.join(shots, "codex-reset-menu.png"), animations: "disabled" });
    await resetItem.click();
    const resetDialog = page.getByRole("dialog", { name: "Reset Codex usage?" });
    await resetDialog.getByText(/Codex Staging/).waitFor();
    await page.screenshot({ path: path.join(shots, "codex-reset-confirm.png"), animations: "disabled" });
    await resetDialog.getByRole("checkbox", { name: "Don't ask again" }).check();
    await resetDialog.getByRole("button", { name: "Cancel" }).click();
    await assert.rejects(fs.access(resetFile), { code: "ENOENT" });
    await openCodexUsage();
    await resetItem.click();
    assert.equal(await resetDialog.getByRole("checkbox", { name: "Don't ask again" }).isChecked(), false);
    await resetDialog.getByRole("checkbox", { name: "Don't ask again" }).check();
    const resetResponse = page.waitForResponse((response) => response.url().endsWith("/api/usage/reset"));
    const skipSave = usageSave();
    await resetDialog.getByRole("button", { name: "Use reset" }).click();
    const redeemed = await resetResponse;
    assert.ok(redeemed.ok(), await redeemed.text());
    assert.equal((await redeemed.json()).outcome, "reset");
    assert.equal((await (await skipSave).json()).skipCodexResetConfirmation, true);
    const persistedUsage = await post("usage/read", { provider: "codex" });
    assert.equal(persistedUsage.resetCredits.availableCount, 0);
    assert.deepEqual(persistedUsage.windows.map((window) => window.usedPercent), [0, 0]);
    await assert.rejects(fs.access(path.join(dir, "codex", "fixture-reset")), { code: "ENOENT" });
    const priorAttempt = await fs.readFile(resetFile, "utf8");
    const repeatedReset = await post("usage/reset", {
      provider: "codex",
      usageReset: { account: codexAccount, creditId: "fixture-credit", availableCount: 1, idempotencyKey: priorAttempt },
    });
    assert.equal(repeatedReset.outcome, "alreadyRedeemed");
    await openCodexUsage();
    await codexDetails.getByRole("meter", { name: "5h", exact: true }).waitFor();
    await codexDetails.getByText("0 rate-limit resets available", { exact: true }).waitFor();
    await resetItem.waitFor({ state: "detached" });
    await page.screenshot({ path: path.join(shots, "codex-reset-empty.png"), animations: "disabled" });
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await post("accounts/manage", { provider: "codex", action: "select", id: "" });
    const systemReset = { account: "", availableCount: 1, idempotencyKey: require("node:crypto").randomUUID() };
    const staleCount = await post("usage/reset", {
      provider: "codex",
      usageReset: { ...systemReset, availableCount: 2 },
    });
    assert.equal(staleCount.outcome, "offerChanged");
    await assert.rejects(fs.access(path.join(dir, "codex", "fixture-reset")), { code: "ENOENT" });
    const limited = await post("chat/create", { workspaceId: ws, provider: "codex" });
    const at = new Date().toISOString();
    const errorPayload = JSON.stringify({ code: "usage_limit", message: "Test Codex quota reached", resetAt: new Date(Date.now() + 3600000).toISOString() });
    execFileSync("sqlite3", [path.join(state, "soviff.db")], {
      input: `PRAGMA trusted_schema=ON; BEGIN;
        INSERT INTO turns(id,thread_id,turn_index,status,started_at,ended_at)
          VALUES('reset-test','${limited.id}',1,'failed','${at}','${at}');
        INSERT INTO items VALUES('reset-test-error','${limited.id}','reset-test',1,'error','failed','${errorPayload}');
        COMMIT;`,
    });
    await page.goto(url + "/#screen=workspaces&ws=" + ws + "&tab=chat:" + limited.id);
    const limitCard = page.locator("[data-native-chat-usage-card]");
    await limitCard.getByRole("button", { name: "Reset now" }).waitFor();
    await page.screenshot({ path: path.join(shots, "codex-reset-chat.png"), animations: "disabled" });
    const chatResetResponse = page.waitForResponse((response) => response.url().endsWith("/api/usage/reset"));
    await limitCard.getByRole("button", { name: "Reset now" }).click();
    const countOnly = await chatResetResponse;
    assert.ok(countOnly.ok(), await countOnly.text());
    assert.equal((await countOnly.json()).outcome, "reset");
    assert.equal(await resetDialog.count(), 0);
    await limitCard.getByRole("button", { name: "Continue", exact: true }).waitFor();

    const recoveryCatalog = await post("accounts/manage", { provider: "codex", action: "add", name: "Reset recovery" });
    const recovery = recoveryCatalog.accounts.find((account) => account.name === "Reset recovery").id;
    const recoveryHome = path.join(state, "codex-homes", recovery);
    await fs.writeFile(path.join(recoveryHome, "fixture-drop-reset-result"), "ok");
    await post("accounts/manage", { provider: "codex", action: "select", id: recovery });
    const managedChat = await post("chat/create", { workspaceId: ws, provider: "codex" });
    await post("thread/send", { id: managedChat.id, repo, provider: "codex", prompt: "Trigger the simulated quota error" });
    await page.goto(url + "/#screen=workspaces&ws=" + ws + "&tab=chat:" + managedChat.id);
    await limitCard.getByRole("button", { name: "Reset now" }).waitFor();
    const recoveryKey = require("node:crypto").randomUUID();
    const lostResponse = await page.request.post(url + "/api/usage/reset", {
      data: { provider: "codex", usageReset: { account: recovery, creditId: "fixture-credit", availableCount: 1, idempotencyKey: recoveryKey } },
    });
    assert.ok(!lostResponse.ok());
    const stopped = once(preview, "exit");
    preview.kill("SIGTERM");
    await stopped;
    preview = startPreview();
    await waitForPreview();
    const afterRestart = await post("usage/read", { provider: "codex", action: "refresh" });
    assert.equal(afterRestart.resetPending, true);
    assert.equal(afterRestart.resetCredits.availableCount, 0);
    await page.goto(url + "/#screen=workspaces&ws=" + ws);
    await openCodexUsage();
    const retryResponse = page.waitForResponse((response) => response.url().endsWith("/api/usage/reset"));
    await codexDetails.getByRole("menuitem", { name: /Retry reset/ }).click();
    const finishedRetry = await retryResponse;
    assert.ok(finishedRetry.ok(), await finishedRetry.text());
    assert.equal((await finishedRetry.json()).outcome, "alreadyRedeemed");
    assert.equal(await fs.readFile(path.join(recoveryHome, "fixture-reset"), "utf8"), recoveryKey);
    assert.equal((await post("usage/read", { provider: "codex" })).resetPending, undefined);
    await post("accounts/manage", { provider: "codex", action: "remove", id: recovery });
    await post("accounts/manage", { provider: "codex", action: "select", id: codexAccount });
    await page.reload();
    await usageTrigger.waitFor();
    await antigravityChip.waitFor({ state: "detached" });
    await usageTrigger.click();
    await enableAntigravity.waitFor();
    const restoredFromRoster = usageSave();
    await enableAntigravity.click();
    assert.deepEqual((await (await restoredFromRoster).json()).hiddenStatusSegments, []);
    await antigravityChip.waitFor();
    await statusBar.press("Shift+F10");
    await antigravityToggle(true).waitFor();
    await page.keyboard.press("Escape");
    await usageTrigger.click();
    await usageMenu.getByRole("menuitem", { name: "Antigravity usage", exact: true }).press("ArrowRight");
    await usageDetails.getByRole("menuitem", { name: "Manage Accounts…" }).click();
    await page.waitForURL(/sec=accounts&target=antigravity/);
    await page.waitForFunction(() => {
      const section = document.querySelector("section#antigravity");
      const pane = section?.closest(".set-inner")?.parentElement;
      if (!pane || !section) return false;
      const bounds = section.getBoundingClientRect();
      const viewport = pane.getBoundingClientRect();
      return bounds.top < viewport.bottom && bounds.bottom > viewport.top &&
        getComputedStyle(section).outlineStyle === "none" &&
        document.activeElement?.getAttribute("aria-label") !== "Usage";
    });
    await page.screenshot({ path: path.join(shots, "accounts-navigation.png"), animations: "disabled" });

    await post("project/update", { id: project.id, patch: { agentTrust: "denied" } });
    const chat = await post("chat/create", { workspaceId: ws, provider: "antigravity" });
    await page.goto(url + "/#screen=workspaces&ws=" + ws + "&tab=chat:" + chat.id);
    const composer = page.locator("[data-native-chat-prompt-editor]:not([data-parked] *, .chat-layer[inert] *):visible");
    await composer.and(page.locator('[contenteditable="true"]')).waitFor();
    await composer.fill("Review the workspace");
    await composer.press("Enter");
    const trustDialog = page.getByRole("dialog", { name: "Trust this folder?" });
    await trustDialog.getByRole("button", { name: "Trust folder" }).waitFor();
    assert.ok(await trustDialog.locator('[data-slot="dialog-description"]').evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    ));
    await page.screenshot({ path: path.join(shots, "agent-folder-trust.png"), animations: "disabled" });
    await trustDialog.getByRole("button", { name: "Cancel" }).click();
    await trustDialog.waitFor({ state: "detached" });
    assert.equal(await composer.textContent(), "Review the workspace");
    await composer.press("Enter");
    await Promise.all([
      page.waitForResponse((response) => response.url().endsWith("/api/thread/send") && response.ok()),
      trustDialog.getByRole("button", { name: "Trust folder" }).click(),
    ]);
    const userMessages = page.locator('[data-native-chat-message-author="user"]:not([data-parked] *, .chat-layer[inert] *):visible');
    const agyReply = page.locator('[data-native-chat-message-author="agent"]:not([data-parked] *, .chat-layer[inert] *):visible')
      .getByText("Workspace reviewed by Antigravity", { exact: true });
    await userMessages.getByText("Review the workspace", { exact: true }).waitFor();
    await agyReply.waitFor();
    assert.equal((await post("projects/list", {}))[0].agentTrust, "denied");

    const legacyRepo = path.join(dir, "Legacy project");
    await fs.mkdir(legacyRepo);
    execFileSync("git", ["init", "-q", legacyRepo]);
    const legacyProject = await post("project/add", { path: legacyRepo });
    await post("project/update", { id: legacyProject.id, patch: { agentTrust: "" } });
    const [legacyWorkspace] = await post("workspaces/list", { projectId: legacyProject.id });
    const legacyChat = await post("chat/create", { workspaceId: legacyWorkspace.id, provider: "antigravity" });
    await page.goto(url + "/#screen=workspaces&ws=" + legacyWorkspace.id + "&tab=chat:" + legacyChat.id);
    await composer.and(page.locator('[contenteditable="true"]')).waitFor();
    await composer.fill("Review the existing project");
    await composer.press("Enter");
    await userMessages.getByText("Review the existing project", { exact: true }).waitFor();
    await agyReply.waitFor();
    assert.equal(await trustDialog.count(), 0);
    const agents = ["running", "waiting_approval"].map((status) => ({
      id: status,
      workspaceId: ws,
      title: status,
      provider: "codex",
      status,
      updatedAt: new Date().toISOString(),
      preview: "",
      approvalId: "",
      approvalKind: "",
      children: [],
    }));
    const activityPage = await browser.newPage();
    activityPage.on("pageerror", (e) => errors.push(e.message));
    await activityPage.route("**/api/agent/cli-updates", (route) => route.fulfill({ json: [] }));
    await activityPage.route("**/api/dashboard/list", (route) => route.fulfill({ json: agents }));
    await activityPage.goto(url + "/#screen=workspaces&ws=" + ws);
    await activityPage.getByLabel("Status bar", { exact: true }).waitFor();
    const activity = activityPage.getByRole("button", { name: "Activity, 1 working · 1 needs you" });
    await activity.getByText("Working", { exact: true }).waitFor();
    assert.equal(await activity.getByText("1", { exact: true }).count(), 2);
    await activity.click();
    await activityPage.locator(".inbox-screen .section-header", { hasText: "Activity inbox" }).waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    preview.kill("SIGTERM");
    await fs.rm(dir, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
