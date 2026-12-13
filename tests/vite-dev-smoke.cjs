const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke() {
  const { screens } = await import("./parity/screens.mjs");
  const root = path.resolve("apps/desktop/frontend");
  const vite = require.resolve("vite", { paths: [root] });
  const { createServer } = await import(pathToFileURL(vite).href);
  const preview = await startTempPreview("soviff-vite-", process.env, {
    fixture: "orca-parity",
    port: process.env.PORT,
  });
  let server, browser;
  try {
    const fixture = (await fs.readdir(preview.state)).find(name => name.startsWith("orca-parity-"));
    await fs.writeFile(path.join(preview.state, fixture, "pagination", "preview.ts"), "export const preview = true;\n");
    server = await createServer({
      root,
      cacheDir: path.join(preview.dir, "vite-cache"),
      server: {
        host: "127.0.0.1",
        port: 0,
        watch: null,
        proxy: { "/api": { target: preview.url, changeOrigin: false } },
      },
    });
    await server.listen();
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const settings = await page.request.post(preview.url + "/api/settings/set", {
      data: { patch: { uiLanguage: "en", darkTheme: "dark" } },
    });
    assert.ok(settings.ok());
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => {
      if (message.type() === "error") errors.push(message.text());
    });
    const [client] = await Promise.all([
      page.waitForResponse(response => new URL(response.url()).pathname === "/@vite/client"),
      page.goto(server.resolvedUrls.local[0] + screens.main.route),
    ]);
    assert.ok(client.ok());
    await page.getByText("I updated the page size to 50. I am checking the pagination tests.", { exact: true }).waitFor().catch(error => {
      throw Error([error.message, ...errors].join("\n"));
    });
    await page.locator("[data-native-chat-prompt-editor]:visible").waitFor();
    await page.getByLabel("Queued messages", { exact: true }).waitFor();
    const composer = await page.locator("[data-native-chat-prompt-editor]:visible").elementHandle();
    await page.locator("button[data-native-chat-tool-run-state]").first().click();
    const patch = page.locator('[data-native-chat-diff-card="index.ts"]');
    await patch.locator('button[aria-expanded="false"]').click();
    await patch.locator('[data-native-chat-diff-line="add"] .shiki-tok').first().waitFor();
    assert.ok(await composer.evaluate(node => node.isConnected));
    const chatUrl = page.url();
    await page.getByRole("button", { name: "Chat settings" }).click();
    await page.getByRole("menuitem", { name: "Chat settings" }).click();
    const preferences = page.getByRole("dialog", { name: "Settings" });
    await preferences.getByRole("heading", { name: "Chat", exact: true }).waitFor();
    assert.ok(await composer.evaluate(node => node.isConnected));
    await page.keyboard.press("Escape");
    await preferences.waitFor({ state: "detached" });
    assert.equal(page.url(), chatUrl);
    assert.ok(await composer.evaluate(node => node.isConnected));
    await page.getByRole("button", { name: "Limits and resources" }).click();
    await page.getByRole("button", { name: "Usage", exact: true }).click();
    await page.getByLabel("Claude usage", { exact: true }).waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("menu", { name: "Usage", exact: true }).waitFor({ state: "hidden" });
    await page.keyboard.press("Escape");
    await page.locator("#workspace-resources").waitFor({ state: "hidden" });
    await page.getByRole("navigation", { name: "Workspace panels" }).getByLabel("Git", { exact: true }).click();
    const changes = page.getByRole("region", { name: "Changes", exact: true });
    await changes.getByRole("button", { name: "index.ts", exact: true }).waitFor();
    const start = await page.evaluate(() => performance.timeOrigin);
    await changes.locator(".rs-section").hover();
    await Promise.all([
      page.waitForEvent("worker", worker => worker.url().includes("diff-preview.worker")),
      changes.getByRole("button", { name: "View all", exact: true }).click(),
    ]);
    await page.locator(".combined-diff .diff-section").filter({ hasText: "preview.ts" })
      .locator(".modified .view-line:visible").first().waitFor();
    assert.equal(await page.evaluate(() => performance.timeOrigin), start);
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto(server.resolvedUrls.local[0] + screens.terminal.route);
    await screens.terminal.show(page);
    const input = await page.locator(".terminal-grid textarea").elementHandle();
    const terminalPid = async () => {
      const result = await page.request.post(preview.url + "/api/pty/list", { data: { workspaceId: "pagination" } });
      assert.ok(result.ok());
      return (await result.json()).find(pty => pty.id === "atlas-shell")?.pid;
    };
    const pid = await terminalPid();
    assert.ok(pid > 0);
    await page.getByRole("button", {name: "Pane actions", exact: true}).click();
    await page.getByRole("menuitem", {name: "Terminal settings", exact: true}).click();
    await preferences.getByRole("heading", { name: "Terminal", exact: true }).waitFor();
    await preferences.getByRole("combobox", {name: "Search settings"}).fill("terminal font size");
    await preferences.getByRole("option", {name: /Font size/}).click();
    await preferences.locator("#font-size.setting-revealed").waitFor();
    assert.ok(await input.evaluate(node => node.isConnected));
    await preferences.getByRole("button", {name:"Close settings"}).click();
    await preferences.waitFor({state:"detached"});
    assert.ok(await input.evaluate(node => node.isConnected));
    assert.equal(await terminalPid(), pid);
    for (const [mode, background, red] of [
      ["dark", "rgb(18, 19, 21)", "#cc6666"],
      ["light", "rgb(29, 31, 35)", "#cc6666"],
      ["dark", "rgb(18, 19, 21)", "#cc6666"],
    ]) {
      await page.emulateMedia({ colorScheme: mode });
      await page.waitForFunction(color => getComputedStyle(document.querySelector(".terminal-grid")).backgroundColor === color, background);
      const options = await page.evaluate(async () => {
        const { getPane } = await import("/src/widgets/terminal-pane/pane.ts");
        const { theme, minimumContrastRatio } = getPane("atlas-shell", "pagination").term.options;
        return { red: theme.red, minimumContrastRatio };
      });
      assert.equal(options.red, red);
      assert.equal(options.minimumContrastRatio, 3);
      assert.ok(await input.evaluate(el => el.isConnected));
      assert.equal(await terminalPid(), pid);
      await page.getByRole("tab", { name: "Terminal 1", exact: true, selected: true }).waitFor();
    }
    await page.goto(server.resolvedUrls.local[0] + screens.activity.route);
    const failed = page.getByRole("group", { name: "Activity status" }).getByRole("button", { name: "Failed" });
    await failed.focus();
    await page.keyboard.press("Space");
    assert.equal(await failed.getAttribute("aria-pressed"), "true");
    await page.locator(".activity-row").getByText("Retry checks", { exact: true }).waitFor();
    await page.goto(server.resolvedUrls.local[0] + screens["right-history"].route);
    await screens["right-history"].show(page);
    await page.locator(".agents-name").filter({ hasText: "Paginate search results" }).click();
    await page.locator(".agents-preview").getByText("Paginate the search results and check the default page size.", { exact: true }).waitFor();
    await page.locator(".agents-preview-file").getByText("index.ts", { exact: true }).waitFor();
    assert.deepEqual(errors, []);
    console.log("PASS Vite dev workspace, transcript, composer, Git preview worker, live terminal theme, activity filter and console");
  } finally {
    await browser?.close();
    await server?.close();
    await preview.close();
  }
}

smoke().catch(error => { console.error(error); process.exitCode = 1; });
