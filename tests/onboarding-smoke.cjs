const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { execFileSync } = require("node:child_process");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const playwright = require(process.env.PLAYWRIGHT_MODULE || "playwright");

async function smoke() {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "soviff-setup-home-"));
  const browser =
    await playwright[process.env.REVIEW_BROWSER || "chromium"].launch();
  let preview, page;
  const errors = [];
  try {
    const bin = path.join(home, "bin");
    await fs.mkdir(bin);
    const stub = path.join(bin, "codex");
    await fs.writeFile(
      stub,
      '#!/bin/sh\ncase "$1" in\n--version) echo "codex-cli 1.0 (fixture)";;\nlogin) if [ "$2" = status ]; then if [ -f "$HOME/login-fixture" ]; then echo "Logged in"; else echo "Not logged in"; exit 1; fi; else echo fixture > "$HOME/login-fixture"; fi;;\n*) exit 1;;\nesac\n',
      { mode: 0o755 },
    );
    preview = await startTempPreview("soviff-onboarding-", {
      ...process.env,
      HOME: home,
      PATH: bin + path.delimiter + process.env.PATH,
      CODEX_HOME: path.join(home, "codex"),
      CLAUDE_CONFIG_DIR: path.join(home, "claude"),
    });
    const captureError = (error) => errors.push(String(error));
    async function openPage() {
      const fresh = await browser.newPage({
        viewport: { width: 1440, height: 900 },
        locale: "en-US",
        reducedMotion: "reduce",
        colorScheme: "dark",
      });
      fresh.setDefaultTimeout(12000);
      fresh.on("pageerror", captureError);
      await fresh.route("**/api/hosted/source", (route) => {
        if (route.request().postDataJSON()?.projectId === "Jira")
          return route.fulfill({ json: "" });
        return route.continue();
      });
      return fresh;
    }
    page = await openPage();
    async function restart() {
      const url = page.url();
      page.off("pageerror", captureError);
      await page.close();
      page = await openPage();
      await page.goto(url);
    }
    const post = async (route, data = {}) => {
      const response = await page.request.post(preview.url + "/api/" + route, {
        data,
      });
      assert.ok(response.ok(), await response.text());
      return response.json();
    };
    const btn = (name) => page.getByRole("button", { name, exact: true });
    const sidebar = () => page.getByRole("complementary", { name: "Workspace sidebar" });
    const addProject = () => sidebar().getByRole("button", { name: "Add project", exact: true });
    const admissionAction = (name) => page.getByRole("menuitem", { name, exact: true });
    async function browseFromSidebar(folder) {
      await addProject().click();
      await admissionAction("Browse folder…").click();
      await page.getByLabel("Project folder path").fill(folder);
      await btn("Open").click();
    }
    async function selectPermissions(label) {
      await page.getByRole("radiogroup", { name: "Default permissions" }).getByRole("radio", { name: label, exact: true }).click();
    }
    const heading = (name) =>
      page.getByRole("heading", { name, exact: true }).waitFor();
    const shots = path.resolve(process.env.REVIEW_SCREENSHOTS || "reports/ui/2E-smoke");
    async function shoot(name) {
      if (process.env.REVIEW_BROWSER === "webkit") return;
      await fs.mkdir(shots, { recursive: true });
      for (const width of [1440, 1180]) {
        await page.setViewportSize({
          width,
          height: width === 1440 ? 900 : 800,
        });
        for (const theme of ["dark", "light"]) {
          await page.emulateMedia({ colorScheme: theme });
          await page.waitForFunction(
            (d) => document.documentElement.classList.contains("dark") === d,
            theme === "dark",
          );
          await page.screenshot({
            path: path.join(shots, name + "-" + theme + "-" + width + ".png"),
            animations: "disabled",
          });
        }
      }
      await page.emulateMedia({ colorScheme: "dark" });
    }
    await fs.mkdir(path.join(home, ".cursor"), { recursive: true });
    await fs.writeFile(path.join(home, ".cursor", "mcp.json"), JSON.stringify({ mcpServers: { docs: { command: "docs-server" }, issues: { url: "https://mcp.example.test" } } }));
    const root = path.join(preview.dir, "sample");
    execFileSync("git", ["init", "-q", root]);
    await fs.mkdir(path.join(root, "src"));
    const imports = path.join(preview.dir, "team");
    for (const folder of [
      "client",
      "services/api",
      "tools/build/cli",
      "ignored/deeper/than/three",
    ]) {
      execFileSync("git", ["init", "-q", path.join(imports, folder)]);
    }
    await post("settings/set", { patch: { notificationsEnabled: false, uiLanguage: "en" } });
    await page.goto(preview.url);
    await heading("How should Soviff look?");
    await page.getByRole("radio", { name: "Русский", exact: true }).click();
    await heading("Как будет выглядеть Soviff?");
    await page.getByRole("radio", { name: "English", exact: true }).click();
    await heading("How should Soviff look?");
    await btn("Notifications").click();
    await btn("Skip").click();
    await heading("Connect code hosting and tasks");
    await btn("Later").click();
    await heading("Bring your MCP servers");
    await btn("Later").click();
    await heading("Add your first project");
    assert.deepEqual((await post("settings/get")).onboarding.completed, []);
    await btn("Theme").click();
    await btn("Agents and permissions").hover();
    await page.getByRole("tooltip", { name: "Agents and permissions", exact: true }).waitFor();
    await page.mouse.move(1, 1);
    await page.setViewportSize({ width: 1920, height: 1200 });
    const column = await page.locator(".ob-main").evaluate((main) => {
      const area = main.getBoundingClientRect();
      const footer = main.querySelector(".ob-footer").getBoundingClientRect();
      const title = main.querySelector("header").getBoundingClientRect();
      return {
        left: footer.left - area.left,
        right: area.right - footer.right,
        top: title.top - area.top,
        bottom: area.bottom - footer.bottom,
        shift: title.left - footer.left,
        edges: [...main.querySelector(".ob-scroll").children].map((child) => child.getBoundingClientRect().left - footer.left),
      };
    });
    assert.ok(Math.abs(column.left - column.right) <= 1, "the step is centered: " + JSON.stringify(column));
    assert.ok([column.shift, ...column.edges].every((offset) => Math.abs(offset) <= 1), JSON.stringify(column));
    assert.ok(column.top > 150 && column.bottom > 150, JSON.stringify(column));
    await shoot("theme");
    await page.getByRole("radio", { name: "Dark", exact: true }).click();
    await page.getByRole("radio", { name: "System", exact: true }).click();
    await btn("Set up later").click();
    await page.getByRole("dialog", { name: "Skip onboarding?" }).waitFor();
    await shoot("skip");
    await btn("No, keep going").click();
    await page
      .getByRole("dialog", { name: "Skip onboarding?" })
      .waitFor({ state: "hidden" });
    await btn("Set up later").click();
    await page
      .getByRole("dialog", { name: "Skip onboarding?" })
      .getByRole("button", { name: "Skip", exact: true })
      .click();
    await heading("Soviff");
    await page.getByText("Start a chat or add a project.", { exact: true }).waitFor();
    await page.locator('[data-sidebar-list="chats"]').click();
    await page.locator(".projectless").getByRole("button", { name: "New chat without a project" }).waitFor();
    assert.equal(
      await page.getByRole("link", { name: "Star on GitHub" }).getAttribute("href"),
      "https://github.com/stormhop/soviff",
    );
    assert.equal(await btn("New workspace").count(), 0);
    await page.locator(".col-main").getByRole("button", { name: "Add project", exact: true }).click();
    await heading("Add project");
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await shoot("empty");
    await restart();
    await heading("Soviff");
    await page.goto(preview.url + "/#/settings/onboarding");
    await btn("Start again").click();
    await heading("How should Soviff look?");
    await btn("Continue").click();
    await heading("Which agents do you use?");
    assert.equal(
      await page.getByRole("radiogroup", { name: "Default permissions" }).getByRole("radio", { checked: true }).getAttribute("aria-label"),
      "Full access",
    );
    await Promise.all([
      page.waitForResponse(
        (r) =>
          r.url().endsWith("/api/settings/set") &&
          r.request().postDataJSON()?.patch?.agentPermissionDefault === "ask" &&
          r.ok(),
      ),
      selectPermissions("Ask for approval"),
    ]);
    await restart();
    await heading("Which agents do you use?");
    assert.equal(
      await page.getByRole("radiogroup", { name: "Default permissions" }).getByRole("radio", { checked: true }).getAttribute("aria-label"),
      "Ask for approval",
    );
    await selectPermissions("Full access");
    await page.getByText("codex-cli 1.0 (fixture)").waitFor();
    await shoot("agents");
    await page
      .locator(".ob-agent")
      .filter({ hasText: "codex-cli 1.0 (fixture)" })
      .getByRole("button", { name: "Sign in" })
      .click();
    await page.getByText("Exited (0)", { exact: false }).first().waitFor();
    assert.equal(
      (await fs.readFile(path.join(home, "login-fixture"), "utf8")).trim(),
      "fixture",
    );
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Close", exact: true })
      .click();
    await page
      .getByRole("tab", { name: "Terminal" })
      .waitFor({ state: "hidden" });
    let systemPermission = "awaiting-permission";
    let settingsOpened = 0;
    await page.route("**/api/notifications/permission", (route) =>
      route.fulfill({ json: systemPermission }),
    );
    await page.route("**/api/notifications/open-settings", (route) => {
      settingsOpened++;
      return route.fulfill({ json: true });
    });
    await page.route("**/api/notifications/system-sounds", (route) =>
      route.fulfill({ json: [
        "Basso", "Blow", "Bottle", "Frog", "Funk", "Glass", "Hero",
        "Morse", "Ping", "Pop", "Purr", "Sosumi", "Submarine", "Tink",
      ] }),
    );
    await btn("Continue").click();
    await heading("Notify you when an agent needs you?");
    await page.getByText("Click Allow in the macOS dialog.", { exact: true }).waitFor();
    const soundPicker = page.getByRole("combobox", { name: "Notification sound", includeHidden: true });
    const soundMenu = page.getByRole("listbox");
    async function selectSound(name, value) {
      await Promise.all([
        page.waitForResponse((response) =>
          response.url().endsWith("/api/settings/set") &&
          response.request().postDataJSON()?.patch?.notificationSound === value &&
          response.ok(),
        ),
        page.getByRole("option", { name, exact: true }).click(),
      ]);
    }
    async function openSoundMenu() {
      await soundPicker.click();
      await soundMenu.waitFor();
      await soundMenu.evaluate((menu) =>
        Promise.all(menu.getAnimations().map((animation) => animation.finished)),
      );
      const [trigger, menu] = await Promise.all([soundPicker.boundingBox(), soundMenu.boundingBox()]);
      const gap = menu.y - (trigger.y + trigger.height);
      assert.ok(gap >= 0 && gap <= 8 && Math.abs(menu.x - trigger.x) <= 1,
        `Expected the sound menu below its trigger, got gap ${gap}px`);
    }
    await openSoundMenu();
    await selectSound("System · Tink", "system:Tink");
    const testResponse = Promise.withResolvers();
    await page.route("**/api/notifications/test-onboarding", async (route) => {
      await testResponse.promise;
      systemPermission = "blocked";
      return route.fulfill({ json: "blocked" });
    });
    const continueButton = btn("Continue");
    try {
      await Promise.all([
        page.waitForRequest((request) => request.url().endsWith("/api/notifications/test-onboarding")),
        btn("Send test notification").click(),
      ]);
      assert.equal(await continueButton.getAttribute("aria-busy"), "false");
      assert.equal(await continueButton.isEnabled(), true);
    } finally {
      testResponse.resolve();
    }
    const permissionWarning = page.getByRole("alert").filter({ hasText: "macOS is not delivering Soviff notifications" });
    await permissionWarning.waitFor();
    assert.equal(settingsOpened, 0);
    assert.equal(await page.getByText("Notifications are not allowed for this application").count(), 0);
    assert.equal((await post("settings/get")).notificationSound, "system:Tink");
    await page.setViewportSize({ width: 1180, height: 800 });
    await page.emulateMedia({ colorScheme: "light" });
    await page.waitForFunction(() => !document.documentElement.classList.contains("dark"));
    await openSoundMenu();
    if (process.env.REVIEW_BROWSER !== "webkit") {
      await page.screenshot({ path: path.join(shots, "notification-sound-menu.png"), animations: "disabled" });
    }
    await selectSound("Silent", "Silent");
    await page.emulateMedia({ colorScheme: "dark" });
    assert.equal((await post("settings/get")).notificationSound, "Silent");
    assert.equal((await post("settings/get")).notificationsEnabled, false);
    await shoot("notifications-blocked");
    await Promise.all([
      page.waitForResponse((response) => response.url().endsWith("/api/notifications/open-settings") && response.ok()),
      permissionWarning.getByRole("button", { name: "Open System Settings" }).click(),
    ]);
    assert.equal(settingsOpened, 1);
    systemPermission = "enabled";
    await heading("Notifications are off in Soviff");
    assert.equal((await post("settings/get")).notificationsEnabled, false);
    await Promise.all([
      page.waitForResponse((response) =>
        response.url().endsWith("/api/settings/set") &&
        response.request().postDataJSON()?.patch?.notificationsEnabled === true &&
        response.ok(),
      ),
      btn("Enable notifications").click(),
    ]);
    await heading("Notifications are enabled");
    assert.equal((await post("settings/get")).notificationsEnabled, true);
    await permissionWarning.waitFor({ state: "hidden" });
    await page.unroute("**/api/notifications/test-onboarding");
    await Promise.all([
      page.waitForResponse((response) => response.url().endsWith("/api/notifications/test-onboarding") && response.ok()),
      btn("Send test notification").click(),
    ]);
    await shoot("notifications");
    await Promise.all([
      page.waitForResponse((response) =>
        response.url().endsWith("/api/settings/set") &&
        response.request().postDataJSON()?.patch?.onboarding?.step === 3 &&
        response.ok(),
      ),
      btn("Continue").click(),
    ]);
    await heading("Connect code hosting and tasks");
    assert.ok((await post("settings/get")).onboarding.completed.includes(2));
    await btn("Connect Jira").waitFor();
    await shoot("integrations");
    for (const service of ["Jira", "GitLab", "GitHub"]) {
      await btn("Connect " + service).click();
      const connect = page.getByRole("dialog", { name: "Connect " + service });
      await connect.waitFor();
      if (service === "Jira") {
        await shoot("connect");
        await connect.getByRole("textbox").first().fill("https://jira.example.test");
      }
      await connect.getByRole("button", { name: "Cancel", exact: true }).click();
      await connect.waitFor({ state: "hidden" });
      await heading("Connect code hosting and tasks");
    }
    await btn("Continue").click();
    await heading("Bring your MCP servers");
    await page.locator('[data-found-server="docs"]').waitFor();
    await shoot("mcp");
    await btn("Add docs").click();
    await page.locator('[data-found-server="docs"]').getByText("Added", { exact: true }).waitFor();
    await btn("Add issues").click();
    await page.locator('[data-found-server="issues"]').getByText("Added", { exact: true }).waitFor();
    assert.deepEqual((await post("settings/get")).mcpServers.map((server) => server.name).sort(), ["docs", "issues"]);
    await btn("Continue").click();
    await heading("Add your first project");
    await shoot("first-project");
    await page
      .getByRole("button", { name: /Existing project or folder/ })
      .click();
    await page.getByLabel("Project folder path").fill(path.join(root, "src"));
    await shoot("existing");
    await btn("Open").click();
    await addProject().waitFor();
    await page.locator("[data-workspace-layout]").locator(".chat-start [data-native-chat-prompt-editor]").waitFor();
    await shoot("primary");
    assert.equal((await post("projects/list"))[0].displayName, "sample");
    assert.equal((await post("projects/list"))[0].agentTrust, "trusted");
    await addProject().click();
    await admissionAction("Browse folder…").waitFor();
    await shoot("add-project");
    await page.keyboard.press("Escape");
    await browseFromSidebar(imports);
    await btn("Scan for repositories").click();
    assert.equal(await page.getByLabel("Folder to scan").inputValue(), await fs.realpath(imports));
    await btn("Scan folder").click();
    await page.getByLabel("Group name").waitFor();
    assert.equal(await page.getByRole("checkbox").count(), 3);
    await page.getByLabel("Group name").fill("Product engineering");
    await shoot("import");
    await btn("Import as group").click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    const grouped = (await post("projects/list")).filter(
      (p) => p.projectGroupName === "Product engineering",
    );
    const header = page.getByRole("button", {
      name: "Product engineering · 3",
    });
    await header.click();
    assert.equal(await header.getAttribute("aria-expanded"), "false");
    await header.click();
    await shoot("project-group");
    assert.equal(grouped.length, 3);
    assert.ok(grouped[0].projectGroupId);
    assert.equal(new Set(grouped.map((p) => p.projectGroupId)).size, 1);
    await page.goto(preview.url + "/#/welcome");
    await page.locator("[data-welcome-workspace] .home-context").waitFor();
    const welcome = page.getByRole("main");
    await sidebar().waitFor();
    assert.equal(await welcome.getByRole("link", { name: "Star on GitHub" }).count(), 0);
    assert.equal(await welcome.getByRole("button", { name: "New workspace" }).count(), 0);
    await page.keyboard.press("Meta+Shift+n");
    await page.getByRole("dialog", { name: "New worktree" }).waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("dialog", { name: "New worktree" }).waitFor({ state: "hidden" });
    await page.keyboard.press("Meta+Shift+ArrowDown");
    await page.waitForURL(/screen=workspaces&ws=/);
    const firstWorkspace = new URLSearchParams(new URL(page.url()).hash.slice(1)).get("ws");
    await page.keyboard.press("Meta+Shift+ArrowUp");
    await page.waitForURL((url) => new URLSearchParams(url.hash.slice(1)).get("ws") !== firstWorkspace);
    await addProject().click();
    await admissionAction("Create new project…").click();
    await page.getByLabel("Parent folder").fill(preview.dir);
    await page.getByLabel("Folder name").fill("new-project");
    await shoot("new");
    await btn("Create project").click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await fs.stat(path.join(preview.dir, "new-project", ".git"));
    await addProject().click();
    await admissionAction("Clone from URL…").click();
    await page.getByLabel("Git URL").fill(root);
    await page.getByLabel("Parent folder").fill(preview.dir);
    await page.getByLabel("Folder name").fill("copy");
    await shoot("clone");
    const cloned = page.waitForResponse((response) =>
      response.url().endsWith("/api/project/add") && response.ok(),
    );
    await btn("Clone").click();
    assert.equal((await (await cloned).json()).agentTrust, "trusted");
    await page.getByRole("dialog", { name: "Clone from URL" }).waitFor({ state: "hidden" });
    await page.keyboard.press(
      process.platform === "darwin" ? "Meta+o" : "Control+o",
    );
    const plain = path.join(preview.dir, "notes");
    await fs.mkdir(plain);
    await page.getByLabel("Project folder path").fill(plain);
    await btn("Open").click();
    await btn("Add as folder").waitFor();
    await shoot("plain-folder");
    await btn("Add as folder").click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    assert.equal(
      (await post("projects/list")).find((p) => p.path.endsWith("/notes")).kind,
      "folder",
    );
    const separate = path.join(preview.dir, "separate");
    execFileSync("git", ["init", "-q", path.join(separate, "docs")]);
    execFileSync("git", ["init", "-q", path.join(separate, "unused")]);
    await browseFromSidebar(separate);
    await btn("Scan for repositories").click();
    await btn("Scan folder").click();
    await page.getByRole("checkbox", { name: "unused" }).uncheck();
    await btn("Import separately").click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    const catalog = await post("projects/list");
    assert.ok(
      catalog.some((p) => p.displayName === "docs" && !p.projectGroupId),
    );
    assert.ok(!catalog.some((p) => p.displayName === "unused"));
    const initialize = path.join(preview.dir, "initialize");
    await fs.mkdir(initialize);
    await browseFromSidebar(initialize);
    await btn("Initialize Git").click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await fs.stat(path.join(initialize, ".git"));
    assert.ok((await post("projects/list")).every((p) => p.agentTrust === "trusted"));
    await page.goto(preview.url + "/#/settings/onboarding");
    await page.getByRole("button", { name: "Theme Complete" }).waitFor();
    await shoot("checklist");
    const settings = await post("settings/get");
    assert.equal(settings.onboarding.done, true);
    for (const step of [0, 1, 2, 4, 5])
      assert.ok(settings.onboarding.completed.includes(step));
    assert.deepEqual(errors, []);
    console.log(
      "Onboarding, resume, skip, checklist, Git root, group import, create, clone and folder admission passed.",
    );
  } catch (error) {
    console.error(
      errors,
      await page
        ?.locator("body")
        .innerText({ timeout: 2000 })
        .catch(() => undefined),
    );
    throw error;
  } finally {
    await browser.close();
    if (preview) await preview.close();
    await fs.rm(home, { recursive: true, force: true });
  }
}
smoke().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
