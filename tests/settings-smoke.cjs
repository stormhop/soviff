const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const { buildFixture } = require("./lib/temp-preview.cjs");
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
  const dir = await fs.mkdtemp(
    path.join(os.tmpdir(), "soviff-settings-smoke-"),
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
  git("config", "user.name", "Soviff Settings Test");
  git("config", "user.email", "test@example.invalid");
  git("add", ".");
  git("commit", "-m", "Initial");

  const previewBin = path.join(dir, "preview");
  buildFixture("preview", previewBin, desktopDir);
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
        locale: "en-US",
        viewport: { width: 1200, height: 900 },
        reducedMotion: "reduce",
      });
      page.on("pageerror", (error) => errors.push(error.message));
      return page;
    }
    let page = await openWindow();
    const seeded = await page.request.post(url + "/api/settings/set", {
      data: { patch: { provider: "codex", uiLanguage: "en" } },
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
    const settingsBundle = /\/SettingsPage-[\w-]+\.js$/;
    let settingsLoads = 0;
    let cliRequests = 0;
    page.on("request", (request) => {
      if (settingsBundle.test(request.url())) settingsLoads++;
      if (request.url().endsWith("/api/settings/cli")) cliRequests++;
    });
    await page.goto(url + "/#screen=workspaces");
    const settingsButton = page.locator(".ws-nav .ws-nav-row").last();
    await settingsButton.waitFor();
    assert.equal(settingsLoads, 0);
    const [prepared] = await Promise.all([
      page.waitForResponse(settingsBundle),
      settingsButton.hover(),
    ]);
    assert.equal(await prepared.finished(), null);
    assert.equal(cliRequests, 0);
    assert.equal(await page.locator(".settings-dialog").count(), 0);
    await settingsButton.click();
    await page.getByRole("combobox", { name: "Interface language" }).waitFor();
    assert.equal(settingsLoads, 1);
    await page.keyboard.press("Escape");
    await page.locator(".settings-dialog").waitFor({ state: "detached" });
    const modifier = await page.evaluate(() => document.documentElement.dataset.os === "mac" ? "Meta" : "Control");
    await page.keyboard.press(modifier + "+,");
    await page.getByRole("heading", { name: "General", exact: true }).waitFor();
    assert.equal(settingsLoads, 1);
    await page.keyboard.press(modifier + "+,");
    await page.locator(".settings-dialog").waitFor({ state: "detached" });
    await page.goto(url + "/#screen=settings");
    await page.getByRole("heading", { name: "General", exact: true }).waitFor();
    let nav = page.locator(".set-nav");
    await nav.getByRole("button", { name: "General", exact: true }).waitFor();
    const gaps = await nav.locator("nav .settings-nav-item + .settings-nav-item").evaluateAll((buttons) =>
      buttons.map((button) => button.getBoundingClientRect().top - button.previousElementSibling.getBoundingClientRect().bottom),
    );
    assert.ok(gaps.length > 3 && gaps.every((gap) => gap >= 2), JSON.stringify(gaps));
    const scope = nav.getByRole("combobox", { name: "Settings scope" });
    await scope.waitFor();
    await page
      .getByRole("switch", { name: "Soviff CLI", exact: true })
      .waitFor();
    const groups = await nav.locator("nav[aria-label=Settings] p").allTextContents();
    assert.deepEqual(groups, ["Spaces", "Application", "Agents", "Code", "System settings"]);
    await scope.click();
    await page.getByRole("option", {name: project.displayName}).click();
    await page.getByLabel("Display name", {exact:true}).waitFor();
    await nav.getByRole("button", {name:"Worktrees",exact:true}).click();
    const prefix = page.getByLabel("Project branch prefix", {exact: true});
    await prefix.fill("temporary/");
    await prefix.press("Escape");
    assert.equal(await prefix.inputValue(), "");
    await prefix.fill("feature/");
    await Promise.all([
      page.waitForResponse(r => r.url().endsWith("/project/update") && r.ok()),
      prefix.press("Enter"),
    ]);
    await nav.getByRole("button", {name: "Show modified settings"}).click();
    const changedPrefix = nav.getByRole("option", {name: /Project branch prefix/});
    await changedPrefix.click();
    await page.getByRole("button", {name: "Reset Project branch prefix"}).click();
    await changedPrefix.waitFor({state: "detached"});
    assert.equal(await prefix.inputValue(), "");
    await nav.getByRole("button", {name: "All sections"}).click();
    await scope.click();
    await page.getByRole("option", {name:"Application"}).click();
    await page.getByLabel("Preview tabs",{exact:true}).waitFor();
    const sections = await nav
      .locator("button[data-settings-section]")
      .evaluateAll((buttons) =>
        buttons.map((button) => [
          button.dataset.settingsSection,
          button.textContent,
        ]),
      );
    sections.push(["repo-" + project.id, "General"], ["accounts", "AI Provider Accounts"], ["quick-commands", "Quick Commands"]);
    if (!sections.some(([id]) => id === "onboarding")) sections.push(["onboarding", "Onboarding checklist"]);
    const search = nav.getByRole("combobox", {
      name: "Search settings",
      exact: true,
    });
    assert.equal(
      await search.evaluate((el) => el === document.activeElement),
      false,
    );
    const menu = nav.getByRole("navigation", { name: "Settings", exact: true });
    const initialScroll = await menu.evaluate((el) => el.scrollTop);
    await nav.getByRole("button", { name: "Providers", exact: true }).click();
    await page
      .getByRole("heading", { name: "Providers", exact: true })
      .first()
      .waitFor();
    assert.equal(await menu.evaluate((el) => el.scrollTop), initialScroll);
    await open("stats");
    await page.waitForFunction(() => {
      const nav = document.querySelector(".set-nav");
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
    await open("input");
    const fontSize = page.locator("#code-font-size input");
    const originalSize = await fontSize.inputValue();
    assert.equal(originalSize, "14");
    await fontSize.fill("999");
    await fontSize.press("Tab");
    await page.locator("#code-font-size [role=alert]").waitFor();
    await fontSize.fill(originalSize);
    await fontSize.press("Tab");
    assert.equal(await fontSize.getAttribute("aria-invalid"), "false");
    await search.fill("Server command");
    await search.press("Enter");
    await waitForRevealed("server-command");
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
    await page.getByLabel("Workspace directory").fill(dir);
    await page.getByLabel("Workspace directory").press("Enter");
    await open("general");
    const previewTabs = page.getByRole("switch", { name: "Preview tabs", exact: true });
    await previewTabs.click();
    await nav.getByRole("button", { name: "Show modified settings" }).click();
    const modifiedTabs = nav.getByRole("option", { name: /Preview tabs/ });
    await modifiedTabs.click();
    await waitForRevealed("preview-tabs");
    await page.getByRole("button", { name: "Reset Preview tabs" }).click();
    await modifiedTabs.waitFor({ state: "detached" });
    assert.equal(await previewTabs.getAttribute("aria-checked"), "true");
    await nav.getByRole("button", { name: "All sections" }).click();
    await previewTabs.click();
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
    await page.getByRole("radio", {name:"Appearance",exact:true}).click();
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
    assert.equal(await page.locator('.settings-dialog input[type="number"]').count(), 0);
    assert.equal(await font.getAttribute("role"), "spinbutton");
    await font.fill("15");
    await font.press("Enter");
    await page.getByRole("button", { name: "Increase Font size", exact: true }).click();
    assert.equal(await font.inputValue(), "16");
    await font.press("ArrowDown");
    assert.equal(await font.inputValue(), "15");
    const lineHeight = page.getByLabel("Line height", { exact: true });
    await lineHeight.fill("1,2");
    await lineHeight.press("ArrowUp");
    assert.equal(await lineHeight.inputValue(), "1.3");
    await page.getByRole("button", { name: "Reset Line height", exact: true }).click();
    await font.fill("500");
    await font.press("Enter");
    await page
      .getByRole("alert")
      .filter({ hasText: "Enter a value between 6 and 96" })
      .waitFor();
    await font.fill("16");
    await font.press("Enter");
    await page.getByRole("radio", { name:"Rendering",exact:true }).click();
    await page
      .getByRole("switch", { name: "Draw bold text in bright colors" })
      .click();
    await page.getByRole("switch", { name: "Inline images" }).click();
    await page
      .getByRole("combobox", { name: "Minimum contrast ratio" })
      .click();
    await page.getByRole("option", { name: "7", exact: true }).click();
    await page.getByRole("radio", {name:"Appearance",exact:true}).click();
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
    await page.getByRole("radio", {name:"Sessions",exact:true}).click();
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
    await open("maintenance");
    await page.getByRole("button", { name: "Rebuild", exact: true }).click();
    await page
      .getByRole("status")
      .filter({ hasText: "Search index rebuilt" })
      .waitFor();
    const downloaded = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export", exact: true }).click();
    assert.equal(
      (await downloaded).suggestedFilename(),
      "soviff-diagnostics.json",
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
    await page.locator(".settings-layout").waitFor({state:"detached"});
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
    await page.getByText("Full Disk Access", { exact: true }).waitFor();
    await page.getByText("Local network", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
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
    await open("repo-" + project.id, "scripts");
    await page.locator("#shared-setup-trust").getByText("No setup commands").waitFor();
    const presets = page.getByLabel("Sparse checkout presets", { exact: true });
    await presets.fill("  = src");
    await presets.press("Tab");
    await page.locator("#sparse-checkout-presets [role=alert]").waitFor();
    for (const [text, expected] of [
      ["app = src", { app: ["src"] }],
      ["docs = docs", { docs: ["docs"] }],
      ["", undefined],
    ]) {
      await presets.fill(text);
      const [response] = await Promise.all([
        page.waitForResponse((r) => r.url().endsWith("/project/update")),
        presets.press("Tab"),
      ]);
      assert.ok(response.ok(), await response.text());
      assert.deepEqual((await response.json()).sparsePresets, expected);
    }
    await open("repo-" + project.id);
    await page.locator("#icon-image input").setInputFiles({
      name: "broken.png",
      mimeType: "image/png",
      buffer: Buffer.from("invalid"),
    });
    await page.locator("#icon-image [role=alert]").waitFor();
    await fs.writeFile(path.join(repo, "soviff.yaml"), "scripts: [");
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
    await open("repo-" + project.id, "files");
    await page
      .locator("#soviff-yaml [role=alert]")
      .filter({ hasText: "soviff.yaml" })
      .waitFor();
    assert.equal(
      await page.locator("#soviff-yaml pre").textContent(),
      "scripts: [",
    );
    await open("repo-" + project.id, "scripts");
    await page.locator("#shared-setup-trust [role=alert]").filter({ hasText: "soviff.yaml" }).waitFor();
    await page
      .getByRole("combobox", { name: "When to run setup", exact: true })
      .click();
    await page.getByRole("option", { name: "Ask every time" }).click();
    await page.getByLabel("Setup script", { exact: true }).fill("echo setup");
    await page.getByLabel("Setup script", { exact: true }).press("Tab");
    await open("repo-" + project.id, "files");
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
    assert.equal(saved.gitFileDiffLayout, "split");
    assert.equal(saved.diffShowWhitespace, true);
    assert.equal(saved.terminalSize, 16);
    assert.equal(saved.terminalMinimumContrast, 7);
    assert.equal(saved.terminalBoldBright, false);
    assert.equal(saved.terminalInlineImages, false);
    assert.equal(JSON.parse(saved.terminalDarkColors).background, "#123456");
    assert.equal(saved.mcpServers[0].command, "node");
    assert.equal(saved.mcpServers[0].env.TEST_VALUE, "example");
    assert.equal(saved.shortcutOverrides["open-settings"].length, 2);
    await open("repo-" + project.id, "scripts");
    assert.equal(
      await page.getByLabel("Setup script", { exact: true }).inputValue(),
      "echo setup",
    );
    await open("repo-" + project.id, "files");
    assert.equal(
      await page.getByLabel("AGENTS.md contents").inputValue(),
      "Saved through settings\n",
    );
    await open("repo-" + project.id, "scripts");
    assert.equal(
      await page
        .getByRole("combobox", { name: "When to run setup", exact: true })
        .innerText(),
      "Ask every time",
    );
    for (const theme of ["dark", "light"]) {
      await open("appearance");
      await page
        .getByRole("radiogroup", { name: "Color mode" })
        .getByRole("radio", { name: theme === "dark" ? "Dark" : "Light", exact: true })
        .click();
      await page
        .locator(
          `html[data-theme="${theme}"]`,
        )
        .waitFor();
      for (const [id, section] of sections) {
        await open(id);
        await page
          .locator(".set-inner")
          .getByRole("heading", { name: section, level: 1, exact: true })
          .waitFor();
        if (id === "terminal") {
          await page.getByRole("radio",{name:"Appearance",exact:true}).click();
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
    await open("appearance");
    for (const [group, name, id, background] of [
      ["Dark theme", "Graphite", "graphite", "rgb(24, 26, 30)"],
      ["Dark theme", "Tokyo Night", "tokyo-night", "rgb(26, 27, 38)"],
      ["Light theme", "Flexoki Paper", "flexoki-paper", "rgb(255, 252, 240)"],
    ]) {
      const choice = page.getByRole("group", { name: group }).getByRole("button", { name, exact: true });
      await choice.click();
      await page.locator(`html[data-theme="${id}"]`).waitFor();
      assert.equal(await choice.getAttribute("aria-pressed"), "true");
      assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--workspace-body").trim()
        .replace(/^#(..)(..)(..)$/, (_, r, g, b) => `rgb(${[r, g, b].map((v) => parseInt(v, 16)).join(", ")})`)), background);
    }
    await page.getByRole("button", { name: "Reset Theme", exact: true }).click();
    await page.getByRole("radiogroup", { name: "Color mode" }).getByRole("radio", { name: "System", checked: true }).waitFor();
    const workspaces = await page.request.post(url + "/api/workspaces/list", {
      data: { projectId: project.id },
    });
    const [workspace] = await workspaces.json();
    await page.goto(url + "/#screen=workspaces&ws=" + workspace.id);
    await page.getByRole("button", { name: "New tab", exact: true }).last().click();
    await page
      .getByRole("group", { name: "New tab actions" })
      .getByRole("menuitem", { name: "Open file…", exact: true })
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
