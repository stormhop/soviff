const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const playwright = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { connectSpaces } = require("./lib/task-navigation.cjs");
const { post } = require("./lib/workspace-smoke.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-recovery-");
  const browser = await playwright[process.env.REVIEW_BROWSER || "chromium"].launch();
  const shots = process.env.REVIEW_SCREENSHOTS;
  try {
    const page = await browser.newPage({ viewport: { width: 1320, height: 840 }, locale: "en-US", reducedMotion: "reduce", colorScheme: "dark" });
    page.setDefaultTimeout(8000);
    const button = (name) => page.getByRole("button", { name, exact: true });
    const shot = async (name, schemes = ["dark", "light"]) => {
      if (!shots) return;
      await fs.mkdir(shots, { recursive: true });
      for (const colorScheme of schemes) {
        await page.emulateMedia({ colorScheme });
        await page.waitForFunction((dark) => document.documentElement.classList.contains("dark") === dark, colorScheme === "dark");
        await page.screenshot({ path: path.join(shots, `${name}-${colorScheme}.png`), animations: "disabled" });
      }
    };
    await post(preview.url, "settings/set", { patch: { uiLanguage: "en", notificationsEnabled: false, onboarding: { step: 1, done: false, completed: [0] } } });

    let phase, installed = false, installs = 0;
    const providers = await post(preview.url, "agent/providers", {});
    await page.route("**/api/agent/providers", (route) => route.fulfill({
      json: providers.map((p) => ({ ...p, ready: p.kind === "claude" && installed })),
    }));
    await page.route("**/api/settings/agents", (route) => route.fulfill({ json: installed ? { claude: "9.9.9 (fixture)" } : {} }));
    await page.route("**/api/agent/runtime-status", (route) => route.fulfill({
      json: { codex: {}, agy: {}, claude: phase ? { phase, operation: "1", downloaded: 20e6, total: 80e6, error: phase === "failed" ? "The download was interrupted." : "" } : {} },
    }));
    await page.route("**/api/agent/runtime-install", (route) => {
      installs++;
      assert.equal(route.request().postDataJSON().provider, "claude");
      phase = "downloading";
      return route.fulfill({ json: true });
    });
    await page.route("**/api/agent/runtime-cancel", (route) => {
      phase = "cancelled";
      return route.fulfill({ json: true });
    });
    await page.goto(preview.url);
    await button("Install Claude").waitFor();
    await button("Install Codex").waitFor();
    await button("Install Antigravity").waitFor();
    await shot("install");
    await button("Install Claude").click();
    await page.getByText("Downloading 20.0 MB of 80.0 MB").waitFor();
    await shot("installing");
    await button("Cancel Claude").click();
    await button("Try again Claude").click();
    await page.getByText("Downloading 20.0 MB of 80.0 MB").waitFor();
    phase = "failed";
    await page.getByRole("alert").filter({ hasText: "The download was interrupted." }).waitFor();
    await button("Try again Claude").click();
    assert.equal(installs, 3);
    installed = true;
    phase = undefined;
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.getByText("9.9.9 (fixture)").waitFor();
    assert.equal(await button("Install Claude").count(), 0);
    assert.equal(await page.getByRole("radio", { name: /Claude/ }).isEnabled(), true);
    await page.unrouteAll({ behavior: "wait" });

    await post(preview.url, "settings/set", { patch: { onboarding: { step: 0, done: true, completed: [0, 1] } } });
    const project = path.join(preview.dir, "Atlas");
    await fs.mkdir(project);
    await post(preview.url, "project/add", { path: project });
    await page.route("**/assets/Tasks-*.js", (route) => route.fulfill({
      contentType: "text/javascript", headers: { "Cache-Control": "no-store" }, body: "throw new Error('Broken tasks view')",
    }));
    await connectSpaces(preview.url, { Jira: "missing" });
    await page.reload();
    await button("Jira").first().click();
    const failedPane = page.getByRole("alert").filter({ hasText: "This part of the window failed" });
    await failedPane.getByText("Broken tasks view").waitFor();
    await shot("pane-error", ["light"]);
    await button("Go back").first().click();
    await failedPane.waitFor({ state: "detached" });
    await page.route("**/assets/SettingsPage-*.js", (route) => route.fulfill({
      contentType: "text/javascript", headers: { "Cache-Control": "no-store" }, body: "throw new Error('Broken settings view')",
    }));
    await button("Settings").first().click();
    await page.getByRole("heading", { name: "Soviff ran into a problem" }).waitFor();
    assert.match(await page.getByRole("link", { name: "Report a problem" }).getAttribute("href"), /issues\/new\?template=bug_report\.yml&version=/);
    await shot("error", ["light"]);
    await post(preview.url, "settings/set", { patch: { uiLanguage: "ru" } });
    await page.evaluate(() => localStorage.clear());
    await button("Open Home").click();
    await page.locator("[data-welcome-workspace]").waitFor();
    await page.emulateMedia({ colorScheme: "dark" });
    await page.waitForFunction(() => document.documentElement.classList.contains("dark"));
    await button("Настройки").first().click();
    await page.getByRole("heading", { name: "В Soviff произошла ошибка" }).waitFor();
    await shot("error-ru", ["dark"]);
    await Promise.all([page.waitForEvent("load"), button("Перезагрузить").click()]);
    await page.getByRole("heading", { name: "В Soviff произошла ошибка" }).waitFor();
    await button("Открыть главный экран").click();
    await page.locator("[data-welcome-workspace]").waitFor();
    await page.unrouteAll({ behavior: "wait" });
    await page.reload();
    await page.locator("[data-welcome-workspace]").waitFor();
    const report = await post(preview.url, "settings/diagnostics", {});
    assert.ok(report.osVersion);
    assert.ok(report.log.some((line) => line.includes("interface error:")), report.log.join("\n"));
    await button("Настройки").first().click();
    await button("Обслуживание").click();
    await page.getByRole("link", { name: "Сообщить", exact: true }).waitFor();
    await shot("maintenance-ru");
    console.log("Agent install, crash recovery and diagnostics passed.");
  } finally {
    await browser.close();
    await preview.close();
  }
}
smoke().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
