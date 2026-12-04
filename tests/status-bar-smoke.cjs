const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { spawn, execFileSync } = require("node:child_process");
const playwright = require(process.env.PLAYWRIGHT_MODULE || "playwright");

(async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "hunklo-status-"));
  const state = path.join(dir, "state");
  await fs.mkdir(state);
  const repo = path.join(dir, "Workspace");
  await fs.mkdir(repo);
  execFileSync("git", ["init", "-q", repo]);
  const desktop = path.resolve("apps/desktop");
  const binary = path.join(dir, "preview");
  execFileSync("go", ["build", "-o", binary, "./cmd/preview"], {
    cwd: desktop,
  });
  const fake = path.join(dir, "fixture-codex");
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
if(process.argv[2]==="login"){fs.writeFileSync(require("node:path").join(process.env.CODEX_HOME,"fixture-login"),"ok");process.exit(0)}
const limits=${JSON.stringify(fixture)};
for(const window of [limits.rateLimits.primary,limits.rateLimits.secondary])window.resetsAt=Math.round(Date.now()/1000)+10080;
require("node:readline").createInterface({input:process.stdin}).on("line",line=>{const message=JSON.parse(line);if(message.id!==undefined)process.stdout.write(JSON.stringify({id:message.id,result:message.method==="account/rateLimits/read"?limits:{}})+"\\n")});
`,
    { mode: 0o700 },
  );
  await fs.writeFile(
    path.join(state, "agent-providers.json"),
    JSON.stringify([
      { id: "codex", name: "Codex", kind: "codex", binary: fake },
    ]),
  );
  const port = 18500 + Math.floor(Math.random() * 800);
  const url = "http://127.0.0.1:" + port;
  const preview = spawn(
    binary,
    ["-listen", "127.0.0.1:" + port, "-state", state],
    {
      cwd: desktop,
      env: {
        ...process.env,
        HOME: dir,
        CODEX_HOME: path.join(dir, "codex"),
        CLAUDE_CONFIG_DIR: path.join(dir, "claude"),
      },
      stdio: "ignore",
    },
  );
  let browser;
  try {
    for (let i = 0; i < 100; i++) {
      try {
        if ((await fetch(url)).ok) break;
      } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    browser = await playwright[process.env.REVIEW_BROWSER || "chromium"].launch({
      executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
    });
    const page = await browser.newPage();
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
          p.pid === terminal.pid && p.workspace === ws && p.kind === "Terminal",
      ),
    );
    await post("settings/set", { patch: { keepComputerAwake: "on" } });
    assert.ok(
      execFileSync("/usr/bin/pmset", ["-g", "assertions"], {
        encoding: "utf8",
      }).includes("Hunklo Keep awake"),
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
    await page.getByLabel("Status bar", { exact: true }).getByText(/CPU/).waitFor();
    const cliPill = page.getByRole("button", { name: "1 update", exact: true });
    await cliPill.click();
    const cliPanel = page.getByRole("dialog", { name: "Agent updates" });
    await cliPanel.getByText("0.130.0 → 0.131.0").waitFor();
    await cliPanel.getByRole("button", { name: "Update, Codex" }).click();
    await page.getByText("Codex updated to 0.131.0").waitFor();
    await cliPill.waitFor({ state: "detached" });
    assert.equal(updated, 1);
    await page.unroute("**/api/agent/cli-updates");
    await page.unroute("**/api/agent/cli-update");
    const shots = path.resolve("reports/control-plane/shots/stage-11");
    await fs.mkdir(shots, { recursive: true });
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
        await footer.getByText(/CPU/).waitFor();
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
          ["Keep awake", "awake"],
          [/^Ports, \d+ workspace ports?$/, "ports"],
        ]) {
          await footer
            .getByRole("button", { name: label, exact: typeof label === "string" })
            .click();
          await page.getByRole(label==="Usage" ? "menu" : "dialog", typeof label === "string" ? { name: label } : {}).first().waitFor();
          await shot(file);
          await page.keyboard.press("Escape");
        }
      }
    await page.goto(url + "/#screen=settings&sec=appearance");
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
    await page.getByLabel("codex account name").fill("Development");
    await page.getByRole("button", { name: "Add account" }).first().click();
    await page
      .getByRole("button", { name: "Activate", exact: true })
      .first()
      .click();
    const id = (await post("accounts/manage", {})).active.codex;
    assert.ok(id);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    const marker = path.join(state, "codex-homes", id, "fixture-login");
    for (let i = 0; i < 100; i++) {
      try {
        await fs.access(marker);
        break;
      } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(await fs.readFile(marker, "utf8"), "ok");
    await page.goto(url + "/#screen=settings&sec=accounts");
    const account = page.getByRole("textbox", {
      name: "Account name",
      exact: true,
    });
    await account.fill("Staging");
    await account.press("Tab");
    await page.screenshot({
      path: path.join(shots, "light-1180-accounts.png"),
      animations: "disabled",
    });
    await page.getByRole("button", { name: "Remove", exact: true }).click();
    await page.getByRole("dialog", { name: /^Remove .+ from Hunklo\?$/ }).getByRole("button", { name: "Remove", exact: true }).click();
    await account.waitFor({ state: "detached" });
    assert.equal((await post("accounts/manage", {})).accounts.length, 0);
    await post("resources/end", {
      id: terminal.id,
      offset: terminal.pid,
      action: "Terminal",
    });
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
