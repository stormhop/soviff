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
  const dir = await fs.mkdtemp(
    path.join(os.tmpdir(), "hunklo-settings-smoke-"),
  );
  const repo = path.join(dir, "repo");
  const stateDir = path.join(dir, "state");
  await fs.mkdir(repo);
  await fs.mkdir(stateDir);
  await fs.writeFile(path.join(repo, "README.md"), "# Settings smoke\n");
  await fs.writeFile(
    path.join(repo, "AGENTS.md"),
    "Existing project instructions\n",
  );
  const git = (...args) =>
    execFileSync("git", ["-C", repo, ...args], { stdio: "pipe" });
  git("init", "-b", "main");
  git("config", "user.name", "Hunklo Settings Test");
  git("config", "user.email", "test@example.invalid");
  git("add", ".");
  git("commit", "-m", "Initial");

  const previewBin = path.join(dir, "preview");
  execFileSync(goBin, ["build", "-o", previewBin, "./cmd/preview"], {
    cwd: desktopDir,
    stdio: "inherit",
  });
  const port = 17421 + Math.floor(Math.random() * 1000);
  const url = `http://127.0.0.1:${port}`;
  const start = () =>
    spawn(previewBin, ["-listen", `127.0.0.1:${port}`, "-state", stateDir], {
      cwd: desktopDir,
      stdio: "pipe",
    });
  let preview = start();
  const browserType =
    process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium;
  const browser = await browserType.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
  });

  try {
    await waitForServer(url);
    const errors = [];
    async function openWindow() {
      const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
      page.on("pageerror", error => errors.push(error.message));
      return page;
    }
    let page = await openWindow();
    const seeded = await page.request.post(url + "/api/settings/set", {
      data: { patch: { provider: "codex" } },
    });
    assert.ok(seeded.ok());
    const add = await page.request.post(url + "/api/project/add", {
      data: { path: repo },
    });
    assert.ok(add.ok(), await add.text());
    const project = await add.json();
    async function open(id, target) {
      await page.goto(
        url +
          "/#screen=settings&sec=" +
          id +
          (target ? "&target=" + target : ""),
      );
      await page.locator(".set-inner h1").waitFor();
    }
    await page.goto(url + "/#screen=settings");
    await page.getByRole("heading", { name: "General", exact: true }).waitFor();
    let nav = page.locator(".set-nav");
    await nav.getByRole("button", { name: "General", exact: true }).waitFor();
    await nav.getByText("Projects", {exact: true}).waitFor();
    await page.getByRole("switch", {name: "Hunklo CLI", exact: true}).waitFor();
    const groups = await nav.locator("nav p").allTextContents();
    assert.deepEqual(groups, ["AI Capabilities", "Set Up", "Workflows", "Interface", "Privacy & Security", "Advanced", "Experimental", "Projects"]);
    const sectionNames = await nav.locator("nav button").allTextContents();
    const search = nav.getByRole("searchbox");
    assert.equal(await search.evaluate(el => el === document.activeElement), false);
    const menu = nav.getByRole("navigation");
    const initialScroll = await menu.evaluate(el => el.scrollTop);
    await nav.getByRole("button", { name: "Agents", exact: true }).click();
    await page.getByRole("heading", { name: "Agents", exact: true }).first().waitFor();
    assert.equal(await menu.evaluate(el => el.scrollTop), initialScroll);
    await open("stats");
    await page.waitForFunction(() => {
      const nav = document.querySelector("nav[aria-label=Settings]");
      const item = nav?.querySelector("[aria-current=page]");
      if (item?.textContent !== "Stats & Usage") return false;
      const bounds = nav.getBoundingClientRect();
      const row = item.getBoundingClientRect();
      return row.top >= bounds.top && row.bottom <= bounds.bottom;
    });
    await search.fill("last workspace activity");
    await search.press("Enter");
    await page.locator("#inactive-for-days.settings-target").waitFor();
    await search.fill("");
    await page.getByLabel("Inactive for days", { exact: true }).fill("45");
    await page.getByLabel("Inactive for days", { exact: true }).press("Enter");
    await page.getByRole("switch", { name: "Automatically delete merged workspaces" }).click();
    await page.getByRole("switch", { name: "Delete chats with deleted workspaces" }).click();
    await open("general");
    await page.getByLabel("Workspace directory").fill(dir);
    await page.getByLabel("Workspace directory").press("Enter");
    await open("shortcuts");
    const record = page.getByRole("button", {
      name: "Record shortcut for Open Settings…",
      exact: true,
    });
    await record.click();
    await record.press("Control+Shift+Y");
    await page.locator(".set-inner h1").click();
    await page.keyboard.press("Control+Shift+Y");
    await page.getByRole("heading",{name:"General",exact:true}).waitFor();
    await open("agents");
    await page
      .getByRole("radio", { name: "Accept edits", exact: true })
      .click();
    await open("developer-permissions");
    await page.getByRole("button", { name: "Add rule" }).click();
    await page.getByLabel("Rule pattern").fill("go test ./...");
    await page.getByLabel("Tool", { exact: true }).fill("Bash");
    await page.getByLabel("Tool", { exact: true }).press("Tab");
    await open("mcp-servers");
    await page.getByRole("button", { name: "Add server" }).click();
    await page.getByLabel("Server name").fill("test-server");
    await page.getByLabel("Server command").fill("node");
    await page.getByLabel("Server command").press("Tab");
    await fs.writeFile(path.join(repo, "hunklo.yaml"), "scripts: [");
    await open("repo-" + project.id);
    await page.locator("#hunklo-yaml [role=alert]").filter({hasText:"hunklo.yaml"}).waitFor();
    assert.equal(await page.locator("#hunklo-yaml pre").textContent(), "scripts: [");
    await page.getByRole("combobox", {name: "When to run setup", exact: true}).click();
    await page.getByRole("option", {name:"Ask every time"}).click();
    await page.getByLabel("Setup script", { exact: true }).fill("echo setup");
    await page.getByLabel("Setup script", { exact: true }).press("Tab");
    await page
      .getByLabel("AGENTS.md contents")
      .fill("Saved through settings\n");
    await Promise.all([
      page.waitForResponse(
        (r) => r.url().endsWith("/project/instructions/save") && r.ok(),
      ),
      page.getByLabel("AGENTS.md contents").press("Tab"),
    ]);
    await page.close();
    const stopped = new Promise((resolve) => preview.once("exit", resolve));
    preview.kill("SIGTERM");
    await stopped;
    preview = start();
    await waitForServer(url);
    page = await openWindow();
    nav = page.locator(".set-nav");
    const saved = await (
      await page.request.post(url + "/api/settings/get", { data: {} })
    ).json();
    assert.equal(saved.agentPermissionDefault, "accept-edits");
    assert.equal(saved.workspaceDirectory, dir);
    assert.equal(saved.cleanupInactiveDays, 45);
    assert.equal(saved.autoCleanup, true);
    assert.equal(saved.deleteWorkspaceChats, true);
    assert.equal(saved.mcpServers[0].command, "node");
    assert.equal(saved.permissions.rules[0].tool, "Bash");
    assert.equal(saved.shortcutOverrides["open-settings"].length, 2);
    await open("repo-" + project.id);
    assert.equal(
      await page.getByLabel("Setup script", { exact: true }).inputValue(),
      "echo setup",
    );
    assert.equal(
      await page.getByLabel("AGENTS.md contents").inputValue(),
      "Saved through settings\n",
    );
    assert.equal(await page.getByRole("combobox", {name:"When to run setup", exact:true}).innerText(), "Ask every time");
    for (const theme of ["dark", "light"]) {
      await open("appearance");
      await page
        .getByRole("radio", {
          name: theme === "dark" ? "Dark" : "Light",
          exact: true,
        })
        .click();
      for (const section of sectionNames) {
        await nav.getByRole("button", { name: section, exact: true }).click();
        const id = new URLSearchParams(new URL(page.url()).hash.slice(1)).get("sec") || section;
        await page.waitForFunction(() => document.querySelector(".set-inner h1")?.textContent === document.querySelector(".set-nav [aria-current=page]")?.textContent);
        if (id === "integrations")
          await page
            .getByText("Checking authentication…").first()
            .waitFor({ state: "hidden" });
        if (process.env.REVIEW_SCREENSHOTS)
          await page.screenshot({
            path: path.join(
              process.env.REVIEW_SCREENSHOTS,
              theme + "-" + (id.startsWith("repo-") ? "project" : id) + ".png",
            ),
          });
      }
    }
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
