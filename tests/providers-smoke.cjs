const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { chromium, webkit } = require(
  process.env.PLAYWRIGHT_MODULE || "playwright",
);
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { post } = require("./lib/workspace-smoke.cjs");

async function main() {
  const home = await fs.mkdtemp(
    path.join(os.tmpdir(), "soviff-agent-catalog-"),
  );
  let preview, browser;
  try {
    const bin = path.join(home, ".local", "bin");
    await fs.mkdir(bin, { recursive: true });
    for (const name of ["codex", "claude"]) {
      await fs.writeFile(path.join(bin, name), "#!/bin/sh\nexit 1\n", {
        mode: 0o700,
      });
    }
    preview = await startTempPreview("soviff-providers-", {
      ...process.env,
      HOME: home,
      PATH: bin + path.delimiter + "/usr/bin:/bin",
    });
    await post(preview.url, "settings/set", {
      patch: { checkAgentCliUpdates: false },
    });
    browser = await (
      process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium
    ).launch({ executablePath: process.env.CHROMIUM_EXECUTABLE || undefined });
    const page = await browser.newPage({ locale: "en-US" });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    for (const kind of ["openai", "anthropic", "openai-compatible"]) {
      const agent = {
        providers: [
          {
            id: "fixture",
            name: "Removed profile",
            kind,
            baseURL: "http://localhost:12345",
          },
        ],
      };
      for (const route of [
        "agent/configure",
        "agent/check-provider",
        "agent/models",
      ]) {
        const response = await page.request.post(
          preview.url + "/api/" + route,
          { data: { agent } },
        );
        assert.equal(response.status(), 400);
        assert.match((await response.json()).error, /installed coding agent/i);
      }
    }
    await page.goto(preview.url + "/#screen=settings&sec=agents");
    await page.getByRole("heading", { name: "Providers", exact:true }).waitFor();
    await page.locator(".provider-summary").filter({hasText:"Not installed"}).first().waitFor();
    await page.locator(".provider-summary").filter({hasText:"Codex"}).click();
    assert.equal(
      await page
        .getByText(/OpenAI.compatible|API key|Add coding agent/i)
        .count(),
      0,
    );
    const codex = page.locator('[data-agent-row="codex"]');
    await codex.getByRole("button", { name: "Codex", exact: true }).waitFor();
    const enabled = codex.getByRole("switch");
    await enabled.click();
    await page.waitForFunction(
      () =>
        document
          .querySelector('[data-agent-row="codex"] [role=switch]')
          ?.getAttribute("aria-checked") === "false",
    );
    assert.ok(
      (await post(preview.url, "settings/get")).disabledAgents.includes(
        "codex",
      ),
    );
    assert.equal(await page.locator('[data-agent-row="cursor"]').count(), 0);
    await page.keyboard.press("Escape");
    await page.locator(".provider-summary").filter({hasText:"Antigravity"}).click();
    const antigravity = page.locator('[data-agent-row="antigravity"]');
    await antigravity.getByRole("button", { name: "Antigravity actions" }).click();
    await page.getByRole("menuitem", { name: "Docs" }).waitFor();
    await page.keyboard.press("Escape");
    assert.deepEqual(errors, []);
    console.log(
      "Agent catalog, availability, installation links and retired API-key connections passed",
    );
  } finally {
    await browser?.close();
    await preview?.close();
    await fs.rm(home, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
