const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { execFileSync } = require("node:child_process");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const playwright = require(process.env.PLAYWRIGHT_MODULE || "playwright");

async function smoke() {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "hunklo-setup-home-"));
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
    preview = await startTempPreview("hunklo-onboarding-", {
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
        reducedMotion: "reduce",
        colorScheme: "dark",
      });
      fresh.setDefaultTimeout(12000);
      fresh.on("pageerror", captureError);
      await fresh.route("**/api/hosted/source", (route) => {
        if (route.request().postDataJSON()?.projectId === "Linear")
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
    async function selectPermissions(label) {
      await page.getByLabel("Default permissions").click();
      await page.getByRole("option", { name: label, exact: true }).click();
    }
    const heading = (name) =>
      page.getByRole("heading", { name, exact: true }).waitFor();
    const shots = path.resolve("reports/orca-ui/parity/2E-smoke");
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
    await page.goto(preview.url);
    await heading("Make it feel like home");
    await btn("Agents").hover();
    await page.getByRole("tooltip", { name: "Agents", exact: true }).waitFor();
    await page.mouse.move(1, 1);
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
    await heading("Add a project to get started");
    await shoot("empty");
    await restart();
    await heading("Add a project to get started");
    await page.goto(preview.url + "/#/settings/dev-tools");
    await btn("Reset onboarding").click();
    await heading("Make it feel like home");
    await btn("Continue").click();
    await heading("Pick your default agent");
    assert.equal(
      await page.getByLabel("Default permissions").innerText(),
      "Full access",
    );
    await Promise.all([
      page.waitForResponse(
        (r) =>
          r.url().endsWith("/api/settings/set") &&
          r.request().postDataJSON()?.patch?.agentPermissionDefault === "ask" &&
          r.ok(),
      ),
      selectPermissions("Ask"),
    ]);
    await restart();
    await heading("Pick your default agent");
    assert.equal(
      await page.getByLabel("Default permissions").innerText(),
      "Ask",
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
    await btn("Continue").click();
    await heading("Set up notifications");
    await page.getByRole("combobox", { name: "Notification sound" }).click();
    await page.getByRole("option", { name: "Silent", exact: true }).click();
    await btn("Send test notification").click();
    await page.getByText("Test notification sent", { exact: true }).waitFor();
    assert.equal((await post("settings/get")).notificationSound, "Silent");
    await shoot("notifications");
    await btn("Allow notifications").click();
    await page
      .getByRole("status")
      .filter({ hasText: /notification/i })
      .first()
      .waitFor();
    await page.route("**/api/notifications/authorize", route => route.fulfill({ json: false }));
    await btn("Allow notifications").click();
    await page.getByText("Allow notifications in System Settings.", { exact: true }).waitFor();
    assert.equal((await post("settings/get")).notificationsEnabled, false);
    await page.unroute("**/api/notifications/authorize");
    await btn("Allow notifications").click();
    await page.getByRole("status").filter({hasText: "Notifications are enabled"}).waitFor();
    await btn("Continue").click();
    await heading("Connect your tools");
    await btn("Add Linear access").waitFor();
    await shoot("integrations");
    await btn("Continue").click();
    await heading("Add your first project");
    await shoot("first-project");
    await page
      .getByRole("button", { name: /Existing project or folder/ })
      .click();
    await page.getByLabel("Project folder path").fill(path.join(root, "src"));
    await shoot("existing");
    await btn("Open").click();
    await btn("Add project").waitFor();
    await page
      .locator(".workspace-landing")
      .getByRole("option", { name: /New workspace/ })
      .waitFor();
    await shoot("primary");
    assert.equal((await post("projects/list"))[0].displayName, "sample");
    await btn("Add project").click();
    await heading("Add project");
    await shoot("add-project");
    await btn("Import repositories from folder").click();
    await page.getByLabel("Folder to scan").fill(imports);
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
    await btn("Add project").click();
    await btn("New repo or folder").click();
    await page.getByLabel("Parent directory").fill(preview.dir);
    await page.getByLabel("Folder name").fill("new-project");
    await shoot("new");
    await btn("Create project").click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await fs.stat(path.join(preview.dir, "new-project", ".git"));
    await btn("Add project").click();
    await btn("Clone from URL").click();
    await page.getByLabel("Repository URL").fill(root);
    await page.getByLabel("Parent directory").fill(preview.dir);
    await page.getByLabel("Folder name").fill("copy");
    await shoot("clone");
    await btn("Clone").click();
    await page.getByText("Exited (0)", { exact: false }).first().waitFor();
    await shoot("clone-terminal");
    await page
      .getByRole("dialog")
      .filter({ has: page.getByRole("tab", { name: "Terminal" }) })
      .getByRole("button", { name: "Close", exact: true })
      .click();
    await btn("Add cloned project").click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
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
    await btn("Add project").click();
    await btn("Import repositories from folder").click();
    const separate = path.join(preview.dir, "separate");
    execFileSync("git", ["init", "-q", path.join(separate, "docs")]);
    execFileSync("git", ["init", "-q", path.join(separate, "unused")]);
    await page.getByLabel("Folder to scan").fill(separate);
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
    await btn("Add project").click();
    await page
      .getByRole("button", { name: /Existing project or folder/ })
      .click();
    await page.getByLabel("Project folder path").fill(initialize);
    await btn("Open").click();
    await btn("Initialize Git").click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await fs.stat(path.join(initialize, ".git"));
    await page.goto(preview.url + "/#/settings/onboarding");
    await page.getByRole("button", { name: "Theme Complete" }).waitFor();
    await shoot("checklist");
    const settings = await post("settings/get");
    assert.equal(settings.onboarding.done, true);
    for (const step of [0, 1, 2, 4])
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
