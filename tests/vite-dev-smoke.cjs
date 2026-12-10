const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke() {
  const { screens } = await import("./parity/screens.mjs");
  const root = path.resolve("apps/desktop/frontend");
  const vite = require.resolve("vite", { paths: [root] });
  const { createServer } = await import(pathToFileURL(vite).href);
  const preview = await startTempPreview("hunklo-vite-", process.env, {
    fixture: "orca-parity",
    port: process.env.PORT,
  });
  let server, browser;
  try {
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
    await page.getByRole("button", { name: "Usage", exact: true }).click();
    await page.getByLabel("Claude usage", { exact: true }).waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("navigation", { name: "Workspace panels" }).getByLabel("Source Control", { exact: true }).click();
    await page.getByRole("region", { name: "Changes" }).getByRole("button", { name: "index.ts", exact: true }).waitFor();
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
    const status = page.getByRole("combobox", { name: "Activity status" });
    await status.focus();
    await page.keyboard.press("Space");
    await page.getByRole("listbox").waitFor();
    await page.keyboard.press("End");
    await page.waitForFunction(() => document.activeElement?.textContent === "Failed");
    await page.keyboard.press("Enter");
    await status.filter({ hasText: "Failed" }).waitFor();
    assert.deepEqual(errors, []);
    console.log("PASS Vite dev workspace, transcript, composer, live terminal theme, activity filter and console");
  } finally {
    await browser?.close();
    await server?.close();
    await preview.close();
  }
}

smoke().catch(error => { console.error(error); process.exitCode = 1; });
