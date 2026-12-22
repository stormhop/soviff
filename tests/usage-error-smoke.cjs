const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

const reason = "Eligibility check failed: Your current account is not eligible for Antigravity, because it is not currently available in your location.";

(async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "soviff-usage-error-"));
  const bin = path.join(home, ".local", "bin");
  const shots = process.env.SMOKE_SHOTS;
  let preview, browser;
  try {
    await fs.mkdir(bin, { recursive: true });
    const refused = path.join(home, "refused");
    await fs.writeFile(refused, "");
    const quota = { groups: [{ name: "Gemini Models", buckets: [{ name: "Weekly", window: "weekly", remaining_fraction: 0.6, reset_time: new Date(Date.now() + 86400000).toISOString() }] }] };
    await fs.writeFile(path.join(bin, "agy"), `#!/bin/sh
case "$*" in
  --version) echo 1.5.23 ;;
  "usage --json")
    if [ -f '${refused}' ]; then echo 'Error: ${reason}' >&2; exit 1; fi
    echo '${JSON.stringify(quota)}' ;;
  *) exit 1 ;;
esac
`, { mode: 0o700 });
    for (const name of ["codex", "claude"]) await fs.writeFile(path.join(bin, name), "#!/bin/sh\nexit 1\n", { mode: 0o700 });
    const repo = path.join(home, "Project");
    execFileSync("git", ["init", "-q", "-b", "main", repo]);
    preview = await startTempPreview("soviff-usage-error-preview-", {
      ...process.env, HOME: home, PATH: bin + path.delimiter + process.env.PATH,
    });
    browser = await (process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium).launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(10000);
    const saved = await page.request.post(preview.url + "/api/settings/set", {
      data: { patch: { onboarding: { done: true }, uiLanguage: "en", themeMode: "dark", checkAgentCliUpdates: false } },
    });
    assert.ok(saved.ok());
    assert.ok((await page.request.post(preview.url + "/api/project/add", { data: { path: repo } })).ok());
    await page.goto(preview.url);
    const segment = page.locator('.usage-roster-trigger:visible [data-quota="antigravity"]').first();
    const alert = segment.getByRole("img", { name: "Could not update" });
    await alert.waitFor();
    assert.equal(await segment.getByLabel("Usage unavailable").count(), 0);
    await page.getByRole("button", { name: "Refresh usage", exact: true }).click();
    await page.waitForTimeout(500);
    assert.equal(await page.getByText("Could not read quota", { exact: false }).count(), 0);
    assert.equal(await page.locator("[data-sonner-toast]").count(), 0);
    await alert.waitFor();
    await page.getByRole("button", { name: "Usage", exact: true }).click();
    const row = page.getByRole("menu", { name: "Usage", exact: true }).getByRole("menuitem", { name: "Antigravity usage" });
    await row.getByText("Could not update", { exact: true }).waitFor();
    await row.press("ArrowRight");
    const panel = page.getByRole("menu", { name: "Antigravity usage" });
    await panel.getByText(reason, { exact: false }).waitFor();
    if (shots) {
      await fs.mkdir(shots, { recursive: true });
      await page.screenshot({ path: path.join(shots, "usage-error.png") });
    }
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await fs.rm(refused);
    await page.getByRole("button", { name: "Refresh usage", exact: true }).click();
    await alert.waitFor({ state: "detached" });
    await segment.getByText("40%", { exact: false }).waitFor();
    console.log("Provider usage error indicator and recovery passed");
  } finally {
    await browser?.close();
    await preview?.close();
    await fs.rm(home, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
