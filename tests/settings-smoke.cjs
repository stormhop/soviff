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
  const testHome = path.join(dir, "home");
  await fs.mkdir(testHome);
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
      env: {
        ...process.env,
        HOME: testHome,
        XDG_CONFIG_HOME: path.join(testHome, ".config"),
      },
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
      const page = await browser.newPage({
        viewport: { width: 1200, height: 900 },
        reducedMotion: "reduce",
      });
      page.on("pageerror", (error) => errors.push(error.message));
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
    async function waitForRevealed(target) {
      await page.waitForFunction((id) => {
        const element = document.getElementById(id);
        const parent = element?.closest(".set-inner")?.parentElement;
        if (!parent || !element || !location.hash.includes("&target=" + id)) return false;
        const bounds = parent.getBoundingClientRect();
        const row = element.getBoundingClientRect();
        return row.top >= bounds.top && row.bottom <= bounds.bottom &&
          getComputedStyle(element).outlineStyle === "none";
      }, target);
    }
    await page.goto(url + "/#screen=settings");
    await page.getByRole("heading", { name: "General", exact: true }).waitFor();
    let nav = page.locator(".set-nav");
    await nav.getByRole("button", { name: "General", exact: true }).waitFor();
    await nav.getByText("Projects", { exact: true }).waitFor();
    await page
      .getByRole("switch", { name: "Hunklo CLI", exact: true })
      .waitFor();
    const groups = await nav.locator("nav p").allTextContents();
    assert.deepEqual(groups, [
      "AI Capabilities",
      "Set Up",
      "Workflows",
      "Interface",
      "Privacy & Security",
      "Advanced",
      "Experimental",
      "Projects",
    ]);
    await nav
      .getByRole("button", { name: project.displayName, exact: true })
      .waitFor();
    const sections = await nav
      .locator("button[data-settings-section]")
      .evaluateAll((buttons) =>
        buttons.map((button) => [
          button.dataset.settingsSection,
          button.querySelector(".truncate").textContent,
        ]),
      );
    assert.ok(sections.some(([id]) => id === "repo-" + project.id));
    sections.push(["onboarding", "Onboarding checklist"]);
    const search = nav.getByRole("combobox", {
      name: "Search settings",
      exact: true,
    });
    assert.equal(
      await search.evaluate((el) => el === document.activeElement),
      false,
    );
    const menu = nav.getByRole("navigation");
    const initialScroll = await menu.evaluate((el) => el.scrollTop);
    await nav.getByRole("button", { name: "Agents", exact: true }).click();
    await page
      .getByRole("heading", { name: "Agents", exact: true })
      .first()
      .waitFor();
    assert.equal(await menu.evaluate((el) => el.scrollTop), initialScroll);
    await open("stats");
    await page.waitForFunction(() => {
      const nav = document.querySelector("nav[aria-label=Settings]");
      const item = nav?.querySelector("[aria-current=page]");
      if (item?.textContent !== "Stats & Usage") return false;
      const bounds = nav.getBoundingClientRect();
      const row = item.getBoundingClientRect();
      return row.top >= bounds.top && row.bottom <= bounds.bottom;
    });
    await page.keyboard.press("Control+f");
    await page.waitForFunction(
      () =>
        document.activeElement?.getAttribute("aria-label") ===
        "Search settings",
    );
    await search.fill("last workspace activity");
    await nav.getByRole("option", { name: /Inactive for days/ }).waitFor();
    await search.press("Enter");
    await waitForRevealed("inactive-for-days");
    await search.press("Escape");
    assert.equal(await search.inputValue(), "");
    await search.fill("termal missing");
    await nav
      .getByRole("status")
      .filter({ hasText: "No settings match" })
      .waitFor();
    await nav.getByRole("button", { name: "Clear search" }).click();
    assert.equal(await search.inputValue(), "");
    await search.fill("Auto save");
    await search.press("ArrowDown");
    assert.match(
      await nav.getByRole("option", { selected: true }).innerText(),
      /delay/i,
    );
    await search.press("Enter");
    await waitForRevealed("auto-save-delay-ms");
    await search.press("Escape");
    await open("workspace-cleanup");
    await page.getByLabel("Inactive for days", { exact: true }).fill("45");
    await page.getByLabel("Inactive for days", { exact: true }).press("Enter");
    await page
      .getByRole("switch", { name: "Automatically delete merged workspaces" })
      .click();
    await page
      .getByRole("switch", { name: "Delete chats with deleted workspaces" })
      .click();
    await open("general");
    await page.getByLabel("Workspace directory").fill(dir);
    await page.getByLabel("Workspace directory").press("Enter");
    await page
      .getByRole("switch", { name: "Preview tabs", exact: true })
      .click();
    await page
      .getByRole("radio", { name: "Tab bar order", exact: true })
      .click();
    await page
      .getByRole("switch", { name: "Confirm closing pinned tabs" })
      .click();
    await open("input");
    const delay = page.getByLabel("Auto save delay (ms)", { exact: true });
    assert.ok(await delay.isDisabled());
    await page.getByRole("switch", { name: "Auto save files" }).click();
    await delay.fill("1500");
    await delay.press("Enter");
    await page.getByRole("radio", { name: "Split", exact: true }).click();
    await page
      .getByRole("switch", { name: "Show whitespace in diffs" })
      .click();
    await open("terminal");
    const sample = page.getByRole("img", { name: "Terminal preview" });
    await sample
      .locator(".xterm-rows")
      .filter({ hasText: "git status --short" })
      .waitFor();
    await page.getByRole("radio", { name: "Dark", exact: true }).click();
    await page
      .getByRole("combobox", { name: "Dark theme", exact: true })
      .click();
    await page
      .getByRole("option", { name: "Solarized Dark", exact: true })
      .click();
    await sample.locator(":scope > [style*='rgb(0, 43, 54)']").waitFor();
    const font = page.getByLabel("Font size", { exact: true });
    await font.fill("500");
    await font.press("Enter");
    await page
      .getByRole("alert")
      .filter({ hasText: "Enter a value between 6 and 96" })
      .waitFor();
    await font.fill("16");
    await font.press("Enter");
    await page
      .getByRole("switch", { name: "Draw bold text in bright colors" })
      .click();
    await page.getByRole("switch", { name: "Inline images" }).click();
    await page
      .getByRole("combobox", { name: "Minimum contrast ratio" })
      .click();
    await page.getByRole("option", { name: "7", exact: true }).click();
    await page
      .getByLabel("Import terminal theme", { exact: true })
      .setInputFiles({
        name: "theme.conf",
        mimeType: "text/plain",
        buffer: Buffer.from("background = #123456\nforeground = #f0f0f0"),
      });
    await page
      .getByRole("status")
      .filter({ hasText: "Theme imported" })
      .waitFor();
    await sample.locator(":scope > [style*='rgb(18, 52, 86)']").waitFor();
    await page
      .getByRole("button", { name: "Manage sessions", exact: true })
      .click();
    await page.getByText("No sessions", { exact: true }).waitFor();
    await open("notifications");
    await page
      .getByRole("button", { name: "Send test notification", exact: true })
      .click();
    await page
      .getByRole("status")
      .filter({ hasText: "Test notification sent" })
      .waitFor();
    await open("session-history");
    await page.getByRole("button", { name: "Rebuild", exact: true }).click();
    await page
      .getByRole("status")
      .filter({ hasText: "Search index rebuilt" })
      .waitFor();
    await open("privacy");
    const downloaded = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export", exact: true }).click();
    assert.equal(
      (await downloaded).suggestedFilename(),
      "hunklo-diagnostics.json",
    );
    await open("shortcuts");
    const record = page.getByRole("button", {
      name: "Record shortcut for Open Settings…",
      exact: true,
    });
    await record.click();
    await record.press("Control+Shift+Y");
    await page.locator(".set-inner h1").click();
    await page.keyboard.press("Control+Shift+Y");
    await page.getByRole("heading", { name: "General", exact: true }).waitFor();
    await open("agents");
    await page
      .getByRole("combobox", { name: "Agent permissions", exact: true })
      .click();
    await page
      .getByRole("option", { name: "Accept edits", exact: true })
      .click();
    await open("developer-permissions");
    await page.getByRole("button", { name: "Add rule" }).click();
    await page.getByLabel("Rule pattern").fill("go test ./...");
    await page.getByLabel("Tool", { exact: true }).fill("Bash");
    await page.getByRole("button", { name: "Save rule" }).click();
    await page.getByRole("button", { name: "Remove rule" }).waitFor();
    await open("mcp-servers");
    await page.getByRole("button", { name: "Add server" }).click();
    await page.getByLabel("Server name").fill("test-server");
    await page.getByLabel("Server command").fill("node");
    await page.getByLabel("Server environment").fill("INVALID");
    await page.getByRole("button", { name: "Save server" }).click();
    await page.getByRole("alert").filter({ hasText: "Expected KEY=value" }).waitFor();
    await page.getByLabel("Server environment").fill("TEST_VALUE=example");
    await page.getByRole("button", { name: "Save server" }).click();
    await page.getByRole("button", { name: "Remove server" }).waitFor();
    await fs.writeFile(path.join(repo, "hunklo.yaml"), "scripts: [");
    await open("repo-" + project.id);
    const trust = page.getByRole("radiogroup", { name: "Agent Folder Trust" });
    await trust.getByRole("radio", { name: "Trust repository", checked: true }).waitFor();
    await Promise.all([
      page.waitForResponse((response) => response.url().endsWith("/project/update") && response.ok()),
      trust.getByRole("radio", { name: "Let agents ask" }).click(),
    ]);
    await open("repo-" + project.id, "agent-folder-trust");
    await waitForRevealed("agent-folder-trust");
    await trust.getByRole("radio", { name: "Let agents ask", checked: true }).waitFor();
    await page
      .locator("#hunklo-yaml [role=alert]")
      .filter({ hasText: "hunklo.yaml" })
      .waitFor();
    assert.equal(
      await page.locator("#hunklo-yaml pre").textContent(),
      "scripts: [",
    );
    await page
      .getByRole("combobox", { name: "When to run setup", exact: true })
      .click();
    await page.getByRole("option", { name: "Ask every time" }).click();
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
    assert.equal(saved.editorPreviewTabsEnabled, false);
    assert.equal(saved.ctrlTabOrderMode, "visual");
    assert.equal(saved.confirmClosePinnedTab, false);
    assert.equal(saved.editorAutoSaveDelayMs, 1500);
    assert.equal(saved.reviewLayout, "split");
    assert.equal(saved.gitFileDiffLayout, "split");
    assert.equal(saved.diffShowWhitespace, true);
    assert.equal(saved.terminalSize, 16);
    assert.equal(saved.terminalMinimumContrast, 7);
    assert.equal(saved.terminalBoldBright, false);
    assert.equal(saved.terminalInlineImages, false);
    assert.equal(JSON.parse(saved.terminalDarkColors).background, "#123456");
    assert.equal(saved.mcpServers[0].command, "node");
    assert.equal(saved.mcpServers[0].env.TEST_VALUE, "example");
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
    assert.equal(
      await page
        .getByRole("combobox", { name: "When to run setup", exact: true })
        .innerText(),
      "Ask every time",
    );
    for (const theme of ["dark", "light"]) {
      await open("appearance");
      await page
        .getByRole("radio", {
          name: theme === "dark" ? "Dark" : "Light",
          exact: true,
        })
        .click();
      await page
        .locator(
          `html[data-theme="${theme === "dark" ? "catppuccin-mocha" : "light"}"]`,
        )
        .waitFor();
      for (const [id, section] of sections) {
        await open(id);
        await page
          .locator(".set-inner")
          .getByRole("heading", { name: section, level: 1, exact: true })
          .waitFor();
        if (id === "integrations")
          await page
            .getByText("Checking authentication…")
            .first()
            .waitFor({ state: "hidden" });
        if (id === "terminal") {
          await page
            .getByRole("img", { name: "Terminal preview" })
            .locator(".xterm-rows")
            .filter({ hasText: "git status --short" })
            .waitFor();
        }
        if (process.env.REVIEW_SCREENSHOTS)
          await page.screenshot({
            animations: "disabled",
            path: path.join(
              process.env.REVIEW_SCREENSHOTS,
              theme + "-" + (id.startsWith("repo-") ? "project" : id) + ".png",
            ),
          });
      }
    }
    const workspaces = await page.request.post(url + "/api/workspaces/list", {
      data: { projectId: project.id },
    });
    const [workspace] = await workspaces.json();
    await page.goto(url + "/#screen=workspaces&ws=" + workspace.id);
    await page.getByRole("button", { name: "Quick actions" }).waitFor();
    await open("session-history", "open-in-the-sidebar");
    await page.getByRole("button", { name: "Open", exact: true }).click();
    await page.getByLabel("Search sessions", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Quick actions" }).click();
    await page.getByRole("button", { name: "New tab", exact: true }).last().click();
    await page
      .getByRole("group", { name: "New tab actions" })
      .getByRole("button", { name: "Open Markdown...", exact: true })
      .click();
    const picker = page.getByRole("dialog", { name: "Open file" });
    const fileSearch = picker.getByPlaceholder("Search files", { exact: true });
    await fileSearch.fill("README.md");
    await picker
      .getByRole("option", { name: "README.md", exact: true })
      .waitFor();
    await fileSearch.press("Enter");
    await picker.waitFor({ state: "hidden" });
    const file = page.getByRole("tab", { name: "README.md", exact: true });
    await file.waitFor();
    assert.equal(
      await file.locator("..").getAttribute("data-preview"),
      "false",
    );
    await file.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Pin", exact: true }).click();
    await file.click();
    await page.keyboard.press("Control+w");
    await file.waitFor({ state: "detached" });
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
