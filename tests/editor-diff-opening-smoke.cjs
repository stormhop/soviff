const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke(browserType, name) {
  const preview = await startTempPreview("soviff-diff-opening-");
  let browser;
  try {
    const repo = path.join(preview.dir, "repo");
    execFileSync("git", ["init", "-b", "main", "-q", repo]);
    const git = (...args) => execFileSync("git", ["-C", repo, ...args]);
    git("config", "user.name", "Review");
    git("config", "user.email", "review@example.test");
    const longPath = path.join(repo, "src", "long-file.go");
    const source = Array.from({ length: 4200 }, (_, i) => `func Work${i + 1}() int { return ${i + 1} }`).join("\n") + "\n";
    await fs.mkdir(path.dirname(longPath), { recursive: true });
    await fs.writeFile(longPath, source);
    await fs.writeFile(path.join(repo, "README.md"), "Opening smoke\n");
    git("add", ".");
    git("-c", "user.name=Review", "-c", "user.email=review@example.test", "commit", "-qm", "Initial file");
    await fs.writeFile(longPath, source.replace("func Work4100() int { return 4100 }", "func Work4100() int { return 4101 }"));

    const post = async (route, data) => {
      const response = await fetch(preview.url + "/api/" + route, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      const text = await response.text();
      assert.equal(response.status, 200, text);
      return JSON.parse(text);
    };
    const project = await post("project/add", { path: repo });
    const [ws] = await post("workspaces/list", { projectId: project.id });
    await post("settings/set", { patch: { editorAutoSave: false, collapseUnchanged: true } });
    const tabs = [{
      id: "source",
      contentType: "editor",
      entityId: "README.md",
      worktreeId: ws.id,
      groupId: "main",
      createdAt: Date.now(),
      label: "README.md",
      sortOrder: 0,
    }];
    await post("workspace/layout/set", {
      workspaceId: ws.id,
      layout: {
        tabs,
        root: { type: "leaf", groupId: "main" },
        groups: [{ id: "main", worktreeId: ws.id, activeTabId: "source", tabOrder: ["source"] }],
        activeGroupId: "main",
      },
    });

    browser = await browserType.launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: "en-US" });
    page.setDefaultTimeout(20000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const apiTiming = [];
    const requestStarted = new Map();
    page.on("request", (request) => {
      if (request.url().includes("/api/diff/section") || request.url().includes("/api/fs/read")) requestStarted.set(request, Date.now());
    });
    page.on("response", (response) => {
      const request = response.request();
      if (requestStarted.has(request)) {
        apiTiming.push({ route: response.url().split("/api/").pop(), status: response.status(), durationMs: Date.now() - requestStarted.get(request), at: Date.now() });
        requestStarted.delete(request);
      }
    });
    await page.goto(preview.url + "/#screen=workspaces&ws=" + ws.id + "&tab=source");
    await page.evaluate(() => {
      (window).__loadingTextSeen = [];
      const capture = (node) => {
        const text = node.nodeType === Node.TEXT_NODE ? node.textContent : node.textContent;
        if (text && /Opening (file|diff|editor)…|Loading (diff|changes|view)…/.test(text))
          (window).__loadingTextSeen.push(text.trim());
      };
      const observer = new MutationObserver((records) => {
        for (const record of records) {
          if (record.type === "characterData") capture(record.target);
          for (const node of record.addedNodes) capture(node);
        }
      });
      observer.observe(document.documentElement, { childList: true, characterData: true, subtree: true });
    });
    await page.locator(".file-editor:visible").waitFor();
    await page.getByLabel("Git", { exact: true }).click();
    const row = page.locator('.right-sidebar .rs-row[data-file="src/long-file.go"]');

    const coldStart = Date.now();
    await row.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Open file", exact: true }).click();
    const file = page.locator('.file-editor:visible').filter({ has: page.locator(".editor-header-path-file", { hasText: "long-file.go" }) });
    await file.locator(".view-line").first().waitFor();
    assert.match((await file.locator(".view-line").first().innerText()).replaceAll("\u00a0", " "), /func Work\d+\(\)/);
    const fileOpenMs = Date.now() - coldStart;
    assert.deepEqual(await page.evaluate(() => (window).__loadingTextSeen), []);

    await page.evaluate((changedText) => {
      const trace = { pointerDown: 0, pointerDownWall: 0, monacoPaint: 0, textPaint: 0, changedPaint: 0 };
      (window).__diffOpenTrace = trace;
      document.addEventListener("pointerdown", (event) => {
        if (!trace.pointerDown && (event.target instanceof Element) && event.target.closest(".rs-path")) {
          trace.pointerDown = performance.now();
          trace.pointerDownWall = Date.now();
        }
      }, true);
      const observer = new MutationObserver(() => {
        if (!trace.pointerDown) return;
        const diff = document.querySelector('.file-editor[data-file-diff="src/long-file.go"]');
        if (!diff || !diff.getClientRects().length || getComputedStyle(diff).visibility === "hidden") return;
        const editor = diff.querySelector(".modified .monaco-editor");
        const lines = [...diff.querySelectorAll(".modified .view-line")];
        const record = (key) => requestAnimationFrame(() => { if (!trace[key]) trace[key] = performance.now(); });
        if (editor && !trace.monacoPaintQueued) {
          trace.monacoPaintQueued = true;
          record("monacoPaint");
        }
        if (lines.length && !trace.textPaintQueued) {
          trace.textPaintQueued = true;
          record("textPaint");
        }
        if (lines.some((line) => line.textContent.replaceAll("\u00a0", " ").includes(changedText)) && !trace.changedPaintQueued) {
          trace.changedPaintQueued = true;
          record("changedPaint");
        }
        if (trace.monacoPaint && trace.textPaint && trace.changedPaint) observer.disconnect();
      });
      observer.observe(document.documentElement, { childList: true, characterData: true, subtree: true });
    }, "func Work4100() int { return 4101 }");
    const diffStart = Date.now();
    await row.locator(".rs-path").click();
    const coldDiff = page.locator('.file-editor[data-file-diff="src/long-file.go"]');
    await coldDiff.locator(".modified .view-line").filter({ hasText: "func Work4100() int { return 4101 }" }).waitFor();
    const coldDiffOpenMs = Date.now() - diffStart;
    assert.equal(
      await page.locator("head style").evaluateAll((sheets) => sheets.filter((sheet) => sheet.textContent.includes("ghost-text")).length),
      0,
      "Monaco must not add a style sheet for each editor",
    );
    await page.getByRole("tab", { name: "README.md", exact: true }).click();
    const diffTab = page.locator('.workspace-tab[data-kind="diff"]').getByRole("tab", { name: "long-file.go", exact: true });
    await diffTab.click();
    const diff = page.locator('.file-editor[data-file-diff="src/long-file.go"]:visible');
    assert.equal(await diff.locator(".editor-header-path").textContent(), "src/long-file.go");
    assert.equal(await diff.locator(".editor-header-mode").textContent(), "(diff)");
    assert.equal(await diffTab.locator(".tab-diff-status").textContent(), "M");
    await diff.locator(".modified .view-line").filter({ hasText: "func Work4100() int { return 4101 }" }).waitFor();
    const monacoDiff = diff.locator(".monaco-diff-editor").last();
    const diffOpenMs = coldDiffOpenMs;
    const pointerDownPerf = await page.evaluate(() => (window).__diffOpenTrace.pointerDown);
    const diffPaint = await page.evaluate(() => {
      const trace = (window).__diffOpenTrace;
      return {
        pointerToMonacoPaintMs: trace.monacoPaint - trace.pointerDown,
        pointerToTextPaintMs: trace.textPaint - trace.pointerDown,
        pointerToChangedPaintMs: trace.changedPaint - trace.pointerDown,
        pointerDownWall: trace.pointerDownWall,
      };
    });
    assert.match((await diff.locator(".modified .view-line").first().innerText()).replaceAll("\u00a0", " "), /func Work\d+\(\)/);
    const visibleChanged = await diff.locator(".modified .view-line").filter({ hasText: "func Work4100() int { return 4101 }" }).first().isVisible();
    assert.equal(visibleChanged, true);
    assert.equal(await diff.locator(".diff-hidden-lines-widget").count(), 0);
    assert.equal(await diff.getByText("Loading diff…", { exact: true }).count(), 0);
    assert.deepEqual(await page.evaluate(() => (window).__loadingTextSeen), []);
    await diff.getByRole("button", { name: "Switch to side-by-side diff" }).click();
    await monacoDiff.locator(".modified .view-line").filter({ hasText: "func Work4100() int { return 4101 }" }).waitFor();
    await diff.getByRole("button", { name: "Switch to inline diff" }).click();
    const changedLine = monacoDiff.locator(".modified .view-line").filter({ hasText: "func Work4100() int { return 4101 }" });
    await changedLine.waitFor();
    const modifier = await page.evaluate(() => navigator.platform.includes("Mac")) ? "Meta" : "Control";
    if (name === "chromium") {
      await changedLine.click();
      await page.keyboard.press(modifier === "Meta" ? "Meta+ArrowUp" : "Control+Home");
    } else {
      await changedLine.click();
      const scrollBox = await monacoDiff.locator(".modified .monaco-editor").boundingBox();
      await page.mouse.move(scrollBox.x + 100, scrollBox.y + 100);
      await page.mouse.wheel(0, -100000);
    }
    await monacoDiff.locator(".modified .view-line").filter({ hasText: "func Work1() int { return 1 }" }).waitFor();
    await monacoDiff.locator(".modified .monaco-editor").click({ position: { x: 220, y: 64 } });
    await page.keyboard.press(modifier === "Meta" ? "Meta+f" : "Control+f");
    const findWidget = page.locator(".find-widget:visible").last();
    await findWidget.waitFor();
    const findInput = findWidget.locator('[aria-label="Find"]');
    await findInput.fill("Work1100");
    await findWidget.getByText("1 of 1", { exact: true }).waitFor();
    await monacoDiff.locator(".modified .view-line").filter({ hasText: "func Work1100() int { return 1100 }" }).waitFor();
    const shots = process.env.REVIEW_SCREENSHOTS || path.join(process.cwd(), "reports/ui/requested-ui/right-recheck");
    const findScreenshot = path.join(shots, `diff-opening-${name}-find.png`);
    await fs.mkdir(path.dirname(findScreenshot), { recursive: true });
    await page.screenshot({ path: findScreenshot });
    await findInput.press("Escape");
    await monacoDiff.locator(".modified .monaco-editor > .overflow-guard > .monaco-scrollable-element").evaluate((element) => { element.scrollTop = element.scrollHeight; element.dispatchEvent(new Event("scroll", { bubbles: true })); });
    await monacoDiff.locator(".modified .view-line").filter({ hasText: "func Work4200() int { return 4200 }" }).waitFor();
    const screenshot = process.env.DIFF_OPENING_SCREENSHOT || path.join(shots, `diff-opening-${name}.png`);
    await fs.mkdir(path.dirname(screenshot), { recursive: true });
    await page.screenshot({ path: screenshot, fullPage: false });
    const expectTheme = async (theme, color) => {
      await page.waitForFunction(({ theme, color }) => {
        if (document.documentElement.dataset.theme !== theme) return false;
        const pane = document.querySelector(".workspace-pane[data-editor-active]");
        return [".workspace-tab-bar", "[data-file-diff] .editor-header", ".modified .monaco-editor-background", ".modified .margin"]
          .every(selector => {
            const node = pane.querySelector(selector);
            return node && getComputedStyle(node).backgroundColor === color;
          });
      }, { theme, color });
    };
    await expectTheme("light", "rgb(253, 253, 254)");
    const originalEditor = await monacoDiff.elementHandle();
    assert.deepEqual(await monacoDiff.locator(".modified .view-lines .view-line:visible").first().evaluate((line) => ({
      size: getComputedStyle(line).fontSize,
      height: line.getBoundingClientRect().height,
    })), { size: "13.5px", height: 20 });
    await post("settings/set", { patch: { themeMode: "dark", darkTheme: "dark" } });
    await expectTheme("dark", "rgb(29, 28, 26)");
    await page.screenshot({ path: path.join(path.dirname(screenshot), `diff-opening-${name}-dark.png`), fullPage: false });
    await post("settings/set", { patch: { darkTheme: "catppuccin-mocha" } });
    await expectTheme("catppuccin-mocha", "rgb(30, 30, 46)");
    await post("settings/set", { patch: { themeMode: "system" } });
    await page.emulateMedia({ colorScheme: "light" });
    await expectTheme("light", "rgb(253, 253, 254)");
    await page.emulateMedia({ colorScheme: "dark" });
    await expectTheme("catppuccin-mocha", "rgb(30, 30, 46)");
    await page.emulateMedia({ colorScheme: "light" });
    await expectTheme("light", "rgb(253, 253, 254)");
    assert.ok(await originalEditor.evaluate((el) => el.isConnected));

    await diff.locator(".modified .monaco-editor").last().click({ position: { x: 220, y: 64 } });
    await page.keyboard.press(modifier === "Meta" ? "Meta+ArrowDown" : "Control+End");
    await page.keyboard.insertText("\nfunc OpenedFromDiff() bool { return true }");
    await diff.locator(".modified .view-line").filter({ hasText: "OpenedFromDiff" }).waitFor();
    await diff.getByRole("button", { name: "Save", exact: true }).click();
    await diff.getByRole("button", { name: "Save", exact: true }).waitFor({ state: "hidden" });
    assert.match(await fs.readFile(longPath, "utf8"), /OpenedFromDiff/);
    const warmFileStart = Date.now();
    await diff.getByRole("button", { name: "Open file", exact: true }).click();
    const warmFile = page.locator('.file-editor:visible:not([data-file-diff])').filter({ has: page.locator(".editor-header-path-file", { hasText: "long-file.go" }) });
    await warmFile.locator(".monaco-editor").waitFor();
    await warmFile.locator(".view-line").first().waitFor();
    const warmFileOpenMs = Date.now() - warmFileStart;
    const warmDiffStart = Date.now();
    await row.locator(".rs-path").click();
    const warmDiff = page.locator('.file-editor[data-file-diff="src/long-file.go"]:visible');
    await warmDiff.locator(".modified .monaco-editor").last().waitFor();
    const warmDiffOpenMs = Date.now() - warmDiffStart;
    await warmDiff.locator(".modified .monaco-editor").last().click({ position: { x: 180, y: 64 } });
    await page.keyboard.press(modifier === "Meta" ? "Meta+ArrowDown" : "Control+End");
    await warmDiff.locator(".modified .view-line").filter({ hasText: "OpenedFromDiff" }).last().waitFor();
    const combinedStart = Date.now();
    await page.getByRole("button", { name: "View all", exact: true }).first().click();
    const combined = page.locator(".combined-diff:visible");
    await combined.waitFor();
    await combined.locator(".modified .view-line").filter({ hasText: "func Work4100() int { return 4101 }" }).first().waitFor();
    const combinedOpenMs = Date.now() - combinedStart;
    assert.deepEqual(await page.evaluate(() => (window).__loadingTextSeen), []);
    await page.screenshot({ path: path.join(path.dirname(screenshot), `diff-opening-${name}-combined.png`), fullPage: false });
    assert.deepEqual(errors, []);
    process.stdout.write(JSON.stringify({ browser: name, fileOpenMs, diffOpenMs, combinedOpenMs, ...diffPaint, warmFileOpenMs, warmDiffOpenMs, apiTiming: apiTiming.map((entry) => ({ ...entry, fromDiffPointerDownMs: entry.at - diffPaint.pointerDownWall })), screenshot }) + "\n");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

async function main() {
  if (process.env.DIFF_OPENING_BROWSER === "webkit") await smoke(webkit, "webkit");
  else if (process.env.DIFF_OPENING_BROWSER === "chromium") await smoke(chromium, "chromium");
  else {
    await smoke(chromium, "chromium");
    await smoke(webkit, "webkit");
  }
}

main().catch((error) => {
  process.stderr.write((error.stack || String(error)) + "\n");
  process.exitCode = 1;
});
