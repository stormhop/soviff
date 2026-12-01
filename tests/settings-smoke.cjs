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
  throw new Error(`Server did not start at ${url}`);
}

(async () => {
  const rootDir = process.cwd();
  const desktopDir = path.join(rootDir, "apps", "desktop");
  const goBin = process.env.GO_BIN || "/usr/local/go/bin/go";
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "hunklo-settings-smoke-"));
  const repo = path.join(dir, "repo");
  const stateDir = path.join(dir, "state");
  await fs.mkdir(repo);
  await fs.mkdir(stateDir);
  await fs.writeFile(path.join(repo, "README.md"), "# Settings smoke\n");
  await fs.writeFile(path.join(repo, "AGENTS.md"), "Existing project instructions\n");
  const git = (...args) => execFileSync("git", ["-C", repo, ...args], { stdio: "pipe" });
  git("init", "-b", "main");
  git("config", "user.name", "Hunklo Settings Test");
  git("config", "user.email", "test@example.invalid");
  git("add", ".");
  git("commit", "-m", "Initial");

  const previewBin = path.join(dir, "preview");
  execFileSync(goBin, ["build", "-o", previewBin, "./cmd/preview"], { cwd: desktopDir, stdio: "inherit" });
  const port = 17421 + Math.floor(Math.random() * 1000);
  const url = `http://127.0.0.1:${port}`;
  const preview = spawn(previewBin, ["-listen", `127.0.0.1:${port}`, "-state", stateDir], {
    cwd: desktopDir,
    stdio: "pipe",
  });
  const browserType = process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium;
  const browser = await browserType.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
  });

  try {
    await waitForServer(url);
    const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const seeded = await page.request.post(url + "/api/settings/set", { data: { patch: { provider: "codex" } } });
    assert.ok(seeded.ok());
    await page.goto(url);
    await page.getByLabel("Project folder path").fill(repo);
    await page.getByRole("button", { name: "Open", exact: true }).click();
    await page.locator(".composer").waitFor();
    await page.getByRole("button", { name: "Settings" }).click();
    await page.locator(".set-nav").getByRole("button", { name: "Harness defaults" }).click();
    const effort = page.getByRole("group", { name: "Default reasoning effort" });
    await effort.getByRole("button", { name: "High", exact: true }).click();
    assert.equal(await page.getByRole("heading", { name: "Limits", exact: true }).count(), 0);
    await page.getByRole("switch", { name: "Retry transient errors" }).waitFor();
    if (process.env.REVIEW_SCREENSHOTS) {
      await page.screenshot({path: path.join(process.env.REVIEW_SCREENSHOTS, "harness-styled.png")});
    }
    await page.locator(".set-nav").getByRole("button", { name: "Permissions" }).click();
    await page.getByRole("button", { name: "Add rule" }).click();
    await page.getByLabel("Rule pattern").fill("go test ./...");
    await page.getByLabel("Tool", { exact: true }).fill("Bash");
    await page.getByRole("button", { name: "Save permission settings" }).click();
    await page.getByText("Permissions saved").waitFor();

    await page.locator(".set-nav").getByRole("button", { name: "Instructions & MCP" }).click();
    await page.getByRole("button", { name: "Add server" }).click();
    await page.getByLabel("Server name").fill("test-server");
    await page.getByLabel("Server command").fill("node");
    await page.getByLabel("Server arguments").fill("--flag\n\n--second");
    await page.getByLabel("Server environment").fill("TOKEN=\nMODE=test");
    await page.getByRole("button", { name: "Save MCP settings" }).click();
    await page.getByText("MCP servers saved").waitFor();

    const instructionEditor = page.getByLabel("AGENTS.md contents");
    await instructionEditor.fill("Saved through settings\n");
    await page.getByRole("button", { name: "Save", exact: true }).first().click();
    await page.getByText("AGENTS.md saved").waitFor();
    await page.reload();
    assert.equal(new URL(page.url()).hash, "#/settings/instructions");
    await page.getByLabel("AGENTS.md contents").waitFor();
    assert.equal(await page.getByLabel("AGENTS.md contents").inputValue(), "Saved through settings\n");

    const settingsResponse = await page.request.post(`${url}/api/settings/get`, { data: {} });
    assert.equal(settingsResponse.status(), 200, await settingsResponse.text());
    const settings = await settingsResponse.json();
    assert.equal(settings.effort, "high");
    for (const key of ["turns", "minutes", "budget", "warn", "onLimit"]) assert.ok(!(key in settings));
    assert.equal(settings.permissions.rules[0].pattern, "go test ./...");
    assert.equal(settings.permissions.rules[0].project, await fs.realpath(repo));
    assert.deepEqual(settings.mcpServers[0].args, ["--flag", "", "--second"]);
    assert.deepEqual(settings.mcpServers[0].env, { TOKEN: "", MODE: "test" });
    assert.equal(await fs.readFile(path.join(repo, "AGENTS.md"), "utf8"), "Saved through settings\n");
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    preview.kill("SIGTERM");
    await fs.rm(dir, { recursive: true, force: true });
  }
})().catch((error) => {
  process.exitCode = 1;
  console.error(error);
});
