const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke() {
  const { screens } = await import("./lib/screens.mjs");
  const root = path.resolve("apps/desktop/frontend");
  const { createServer } = await import(pathToFileURL(require.resolve("vite", { paths: [root] })).href);
  const isWebKit = process.env.REVIEW_BROWSER === "webkit";
  const shots = process.env.REVIEW_SCREENSHOTS;
  let server, browser, preview, page;
  try {
    preview = await startTempPreview("soviff-appearance-", process.env, { fixture: "demo" });
    const home = path.join(
      preview.state,
      (await fs.readdir(preview.state)).find((name) => name.startsWith("demo-")),
    );
    const ghostty = path.join(home, "ghostty");
    await fs.mkdir(ghostty, { recursive: true });
    await fs.writeFile(path.join(ghostty, "config"), "background = #334455\nforeground = #ffeedd\n");
    server = await createServer({
      root,
      cacheDir: path.join(preview.dir, "vite-cache"),
      server: { host: "127.0.0.1", port: 0, watch: null, proxy: { "/api": { target: preview.url } } },
    });
    await server.listen();
    browser = await (isWebKit ? webkit : chromium).launch();
    page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
      locale: "en-US",
      colorScheme: "dark",
      reducedMotion: "reduce",
    });
    page.setDefaultTimeout(7500);
    const errors = [];
    const received = [];
    page.on("websocket", (socket) => {
      if (new URL(socket.url()).pathname !== "/pty") return;
      socket.on("framesent", ({ payload }) => {
        if (!Buffer.isBuffer(payload) || payload[0] !== 1 || payload[1] !== 0x12) return;
        const end = 3 + payload[2];
        if (payload.toString("utf8", 3, end) === "atlas-shell")
          received.push(payload.toString("utf8", end + 4));
      });
    });
    page.on("pageerror", (e) => {
      errors.push(e.message);
      console.error(e.message);
    });
    await page.addInitScript(() => {
      window.copied = "";
      Object.defineProperty(navigator.clipboard, "writeText", {
        value: async (s) => {
          window.copied = s;
        },
      });
      Object.defineProperty(navigator.clipboard, "readText", { value: async () => window.copied });
    });
    const post = async (route, data = {}) => {
      const r = await page.request.post(preview.url + "/api/" + route, { data });
      assert.ok(r.ok(), await r.text());
      return r.json();
    };
    const snap = async (name) => {
      if (!shots) return;
      await fs.mkdir(shots, { recursive: true });
      await page.screenshot({ path: path.join(shots, name + ".png") });
    };
    const prefs = page.getByRole("dialog", { name: "Settings" });
    const radio = (name) => prefs.getByRole("radio", { name, exact: true });
    const label = (name) => prefs.getByLabel(name, { exact: true });
    const button = (name) => page.getByRole("button", { name, exact: true });
    const menu = (name) => page.getByRole("menuitem", { name, exact: true });
    const saved = async (key, value, change) => {
      const [r] = await Promise.all([
        page.waitForResponse((r) => r.url().endsWith("/api/settings/set") && key in r.request().postDataJSON().patch),
        change(),
      ]);
      assert.ok(r.ok(), await r.text());
      const result = await r.json();
      assert.equal(result[key], value);
      console.log(key, result[key]);
    };
    const fill = (name, key, value) =>
      saved(key, value, async () => {
        await label(name).fill(String(value));
        await label(name).blur();
      });
    const toggle = (name, key, value) =>
      saved(key, value, () => prefs.getByRole("switch", { name, exact: true }).click());
    const select = (name, option, key, value) =>
      saved(key, value, async () => {
        await prefs.getByRole("combobox", { name, exact: true }).click();
        await page.getByRole("option", { name: option, exact: true }).click();
      });
    const url = server.resolvedUrls.local[0];
    const open = async () => {
      await button("Pane actions").click();
      await menu("Terminal settings").click();
      await radio("Appearance").waitFor();
    };
    const close = async () => {
      await button("Close settings").click();
      await prefs.waitFor({ state: "detached" });
    };
    await post("settings/set", {
      patch: {
        uiLanguage: "en",
        themeMode: "system",
        darkTheme: "dark",
        terminalShell: "/bin/sh",
        terminalShellArgs: "",
      },
    });
    await page.goto(url + screens.terminal.route);
    await screens.terminal.show(page);
    const pane = await page.evaluateHandle(async () => {
      const { getPane } = await import("/src/widgets/terminal-pane/pane.ts");
      return getPane("atlas-shell", "pagination");
    });
    const live = async () =>
      pane.evaluate((p) => {
        const o = p.term.options;
        return {
          bg: getComputedStyle(p.host).backgroundColor,
          fg: o.theme.foreground,
          cursor: o.theme.cursor,
          style: o.cursorStyle,
          blink: o.cursorBlink,
          family: o.fontFamily,
          weight: o.fontWeight,
          size: o.fontSize,
          line: o.lineHeight,
          ligatures: !!p.ligatures,
          gpu: !!p.gpu,
          bold: o.drawBoldTextInBrightColors,
          contrast: o.minimumContrastRatio,
          images: !!p.images,
          alt: o.macOptionIsMeta,
          scrollback: o.scrollback,
        };
      });
    const pid = async () => (await post("pty/list")).find((p) => p.id === "atlas-shell").pid;
    const initialPid = await pid();
    const write = (data) => pane.evaluate((p, text) => new Promise((resolve) => p.term.write(text, resolve)), data);
    const input = page.locator(".terminal-grid textarea").first();
    const check = async (expected) => {
      const current = await live();
      for (const [k, v] of Object.entries(expected)) assert.equal(current[k], v, k);
    };
    const checkCopy = async (enabled) => {
      await page.evaluate(() => {
        window.copied = "";
      });
      await write("\r\ncopy-marker");
      await pane.evaluate((p) => p.term.select(0, p.term.buffer.active.baseY + p.term.buffer.active.cursorY, 11));
      assert.equal(await page.evaluate(() => window.copied), enabled ? "copy-marker" : "");
      await pane.evaluate((p) => p.term.clearSelection());
      await write("\x1b]52;c;" + Buffer.from("OSC тест").toString("base64") + "\x07");
      assert.equal(await page.evaluate(() => window.copied), enabled ? "OSC тест" : "");
    };
    const checkPaste = async (enabled) => {
      received.length = 0;
      await page.evaluate(() => {
        window.copied = "paste-marker";
      });
      await page
        .locator(".terminal-grid .xterm-screen")
        .first()
        .click({ button: "right", position: { x: 12, y: 10 } });
      await page.waitForTimeout(150);
      assert.equal(await page.evaluate(() => window.copied), "paste-marker");
      assert.equal(received.join("").includes("paste-marker"), enabled);
      await input.press("Control+u");
    };
    const altKey = async () => {
      await input.focus();
      await page.waitForTimeout(100);
      received.length = 0;
      await page.keyboard.press("Alt+b");
      await page.waitForTimeout(100);
      console.log("Alt+b", JSON.stringify(received));
      return received.join("");
    };
    const initial = await live();
    console.log("renderer", initial.gpu ? "WebGL" : "DOM");
    await check({ bg: "rgb(29, 28, 26)", size: 14, style: "block", blink: true, alt: true, images: true });
    for (const [darkTheme, colorScheme, background] of [
      ["catppuccin-mocha", "dark", "rgb(30, 30, 46)"],
      ["catppuccin-mocha", "light", "rgb(253, 253, 254)"],
      ["dark", "dark", "rgb(29, 28, 26)"],
    ]) {
      await post("settings/set", { patch: { darkTheme } });
      await page.emulateMedia({ colorScheme });
      await page.waitForFunction((color) => getComputedStyle(document.querySelector(".terminal-grid")).backgroundColor === color, background);
      assert.equal(await pid(), initialPid);
    }
    await checkCopy(false);
    await checkPaste(false);
    assert.ok((await altKey()).includes("\x1bb"));
    await open();
    await fill("Scrollback rows", "terminalScrollback", 20);
    await write("scrollback test\r\n".repeat(120));
    assert.equal(await pane.evaluate((p) => p.term.buffer.active.length - p.term.rows), 20);
    await radio("Appearance").click();
    const sample = prefs.getByRole("img", { name: "Terminal preview" });
    await sample.locator(".xterm-rows").filter({ hasText: "git status" }).waitFor();
    await sample.locator(".xterm-cursor-block").waitFor();
    assert.notEqual(await sample.locator(".xterm-cursor").evaluate((n) => getComputedStyle(n).animationName), "none");
    await snap("appearance");
    await saved("terminalTheme", "light", () => radio("Light").click());
    await check({ bg: "rgb(255, 255, 255)", contrast: 4.5 });
    await snap("light");
    await select("Light theme", "Solarized Light", "terminalLightTheme", "solarized");
    await check({ bg: "rgb(253, 246, 227)" });
    await fill("Light color overrides", "terminalLightColors", '{"background":"#eeeedd"}');
    await check({ bg: "rgb(238, 238, 221)" });
    await saved("terminalLightColors", "{}", () => button("Reset Light color overrides").click());
    await check({ bg: "rgb(253, 246, 227)" });
    await saved("terminalTheme", "dark", () => radio("Dark").click());
    await select("Dark theme", "Dark", "terminalDarkTheme", "dark");
    await check({ bg: "rgb(18, 19, 21)" });
    await select("Dark theme", "Solarized Dark", "terminalDarkTheme", "solarized");
    await check({ bg: "rgb(0, 43, 54)" });
    await select("Dark theme", "Catppuccin Mocha", "terminalDarkTheme", "catppuccin-mocha");
    await check({ bg: "rgb(30, 30, 46)" });
    const custom = label("Dark color overrides");
    await custom.fill('{"background":"invalid"}');
    await custom.blur();
    await prefs.getByRole("alert").filter({ hasText: "Invalid color" }).waitFor();
    await check({ bg: "rgb(30, 30, 46)" });
    await fill("Dark color overrides", "terminalDarkColors", '{"background":"#112233","cursor":"#abcdef"}');
    await check({ bg: "rgb(17, 34, 51)", cursor: "#abcdef" });
    await saved("terminalDarkColors", '{"background":"#abcdef","foreground":"#101010"}', () =>
      label("Import terminal theme").setInputFiles({
        name: "theme.yaml",
        mimeType: "text/yaml",
        buffer: Buffer.from('colors:\n  background: "#abcdef"\n  foreground: "#101010"'),
      }),
    );
    await check({ bg: "rgb(171, 205, 239)" });
    await saved("terminalDarkColors", '{"background":"#334455","foreground":"#ffeedd"}', () =>
      button("Import Ghostty config").click(),
    );
    await check({ bg: "rgb(51, 68, 85)", fg: "#ffeedd" });
    await fs.mkdir(path.join(ghostty, "themes"), { recursive: true });
    await fs.writeFile(path.join(ghostty, "themes/Night Sky"), "background = #123456\nforeground = #fedcba\npalette = 1=#cc1122\n");
    await fs.writeFile(path.join(ghostty, "config"), 'theme = light:Day,dark:Night Sky\nforeground = #abcdef\nfont-family = "Menlo"\nfont-size = 15\ncursor-style = underline\n');
    const importDialog = page.getByRole("dialog", { name: "Import Ghostty settings?" });
    const includeStyle = importDialog.getByRole("checkbox");
    await button("Import Ghostty config").click();
    assert.equal(await includeStyle.isChecked(), false);
    await snap("ghostty-options");
    await saved("terminalDarkColors", '{"background":"#123456","foreground":"#abcdef","red":"#cc1122"}', () => button("Import").click());
    await check({ size: 14, style: "block" });
    await button("Import Ghostty config").click();
    await includeStyle.click();
    await saved("terminalSize", 15, () => button("Import").click());
    await check({ family: "Menlo, monospace", size: 15, style: "underline" });
    await check({ bg: "rgb(18, 52, 86)", fg: "#abcdef" });
    assert.equal(await pid(), initialPid);
    await snap("ghostty");
    await button("Reset Font family").click();
    await button("Reset Font size").click();
    await button("Reset Cursor shape").click();
    await saved("terminalDarkColors", "{}", () => button("Reset Dark color overrides").click());
    await saved("terminalTheme", "match", () => radio("Match app").click());
    await check({ bg: "rgb(30, 30, 46)" });
    for (const [name, value] of [
      ["Normal", "normal"],
      ["Medium", "500"],
      ["Bold", "bold"],
    ]) {
      await select("Font weight", name, "terminalWeight", value);
      await check({ weight: value });
      const weights = await page.evaluate(
        async (w) => (await document.fonts.load(w + ' 14px "IBM Plex Mono"', "Aя")).map((f) => f.weight),
        value,
      );
      assert.ok(weights.includes({ normal: "400", bold: "700" }[value] || value));
    }
    await fill("Font family", "terminalFont", "Menlo, monospace");
    await fill("Font size", "terminalSize", 19);
    await fill("Line height", "terminalLineHeight", 1.3);
    await check({ size: 19, line: 1.3, family: "Menlo, monospace" });
    await saved("terminalCursor", "underline", () => radio("Underline").click());
    await sample.locator(".xterm-cursor-underline").waitFor();
    await saved("terminalCursor", "bar", () => radio("Bar").click());
    await sample.locator(".xterm-cursor-bar").waitFor();
    await toggle("Blink cursor", "terminalBlink", false);
    await fill("Cursor opacity", "terminalCursorOpacity", 0.5);
    await check({ style: "bar", blink: false, cursor: "#f5e0dc80" });
    await sample.locator(".xterm-cursor-bar").waitFor();
    assert.equal(await sample.locator(".xterm-cursor").evaluate((n) => getComputedStyle(n).animationName), "none");
    await toggle("Ligatures", "terminalLigatures", true);
    await check({ ligatures: true });
    await sample.scrollIntoViewIfNeeded();
    await snap("preview-changed");
    await toggle("Ligatures", "terminalLigatures", false);
    await check({ ligatures: false });
    await radio("Rendering").click();
    await toggle("GPU acceleration", "terminalGPU", false);
    await check({ gpu: false });
    await toggle("Draw bold text in bright colors", "terminalBoldBright", false);
    for (const n of [1, 2, 3, 4.5, 7, 21, 0]) {
      await select("Minimum contrast ratio", n ? String(n) : "Auto", "terminalMinimumContrast", n);
      await check({ contrast: n || 3 });
    }
    await toggle("Inline images", "terminalInlineImages", false);
    await fill("Inactive pane opacity", "terminalInactiveOpacity", 0.6);
    await check({ bold: false, images: false });
    await radio("Interaction").click();
    await toggle("Option as Alt", "terminalOptionAlt", false);
    await toggle("Copy on select", "terminalCopySelect", true);
    await toggle("Right-click paste", "terminalRightPaste", true);
    await toggle("Focus follows mouse", "terminalFocusMouse", true);
    await toggle("OSC 52 clipboard", "terminalClipboard", true);
    await close();
    await check({ alt: false });
    await checkCopy(true);
    await checkPaste(true);
    assert.ok(!(await altKey()).includes("\x1bb"));
    assert.equal(await pid(), initialPid);
    const image = "\x1bPq#0;2;100;0;0#0!24~-!24~-!24~\x1b" + String.fromCharCode(92);
    await write(image);
    assert.equal(await pane.evaluate((p) => !!p.images), false);
    await write("\r\n\x1b[1;31mcolored-marker\x1b[0m");
    const marker = page.locator(".terminal-grid .xterm-bold").filter({ hasText: "colored-marker" }).last();
    await marker.waitFor();
    assert.match(await marker.getAttribute("class"), /xterm-fg-1\b/);
    await open();
    await radio("Rendering").click();
    await toggle("Inline images", "terminalInlineImages", true);
    await toggle("Draw bold text in bright colors", "terminalBoldBright", true);
    await close();
    await check({ bold: true, images: true });
    await pane.evaluate((p) => p.term.clearSelection());
    assert.match(await marker.getAttribute("class"), /xterm-fg-9\b/);
    await write(image);
    assert.ok(await pane.evaluate((p) => p.images.storageUsage > 0));
    await open();
    await radio("Rendering").click();
    await toggle("GPU acceleration", "terminalGPU", true);
    await close();
    await check({ gpu: initial.gpu });
    await page.getByRole("tab", { name: "Terminal 1", exact: true }).click({ button: "right" });
    await menu("Split right").click();
    const panes = page.locator(".terminal-pane:visible");
    await panes.nth(1).locator("textarea").waitFor({ state: "attached" });
    await panes.nth(1).click();
    await page.waitForFunction(() => document.querySelector(".terminal-pane")?.style.opacity === "0.6");
    await panes.first().hover();
    await page.waitForFunction(() => document.querySelector(".terminal-pane")?.style.opacity === "1");
    assert.equal(await panes.nth(1).evaluate((n) => getComputedStyle(n).opacity), "0.6");
    await snap("split");
    await post("pty/kill-all");
    await fs.writeFile(path.join(ghostty, "themes/Day"), "background = #f8f8ff\nforeground = #112233\n");
    await post("settings/set", { patch: { uiLanguage: "ru", themeMode: "light", terminalTheme: "match" } });
    await page.goto(url + "#screen=settings&sec=terminal&target=import-terminal-theme");
    const importGhostty = button("Импортировать конфигурацию Ghostty");
    await importGhostty.click();
    const russianDialog = page.getByRole("dialog", { name: "Импортировать настройки Ghostty?" });
    await russianDialog.getByRole("checkbox", { name: "Также импортировать настройки шрифта и курсора" }).waitFor();
    await snap("ghostty-options-ru-light");
    await russianDialog.getByRole("button", { name: "Отмена" }).click();
    assert.equal((await post("settings/get")).terminalLightColors, "{}");
    await importGhostty.click();
    await saved("terminalLightColors", '{"background":"#f8f8ff","foreground":"#abcdef"}', () =>
      russianDialog.getByRole("button", { name: "Импортировать", exact: true }).click(),
    );
    assert.deepEqual(errors, []);
    console.log("PASS live terminal settings and preview");
  } catch (e) {
    if (page && shots) await page.screenshot({ path: path.join(shots, "failure.png") });
    throw e;
  } finally {
    await browser?.close();
    await server?.close();
    await preview?.close();
  }
}
smoke().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
