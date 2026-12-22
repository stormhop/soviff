const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-edit-diff-");
  let browser;
  try {
    const repo = path.join(preview.dir, "repo");
    execFileSync("git", ["init", "-b", "main", "-q", repo]);
    const git = (...args) => execFileSync("git", ["-C", repo, ...args]);
    git("config", "user.name", "Review");
    git("config", "user.email", "review@example.test");
    const source = path.join(repo, "main.go");
    const longLine = 'var Description = "' + "long text ".repeat(18) + '"\n';
    await fs.writeFile(source, "package main\n\nvar Value = 1\n" + longLine);
    git("add", ".");
    git("-c", "user.name=Review", "-c", "user.email=review@example.test", "commit", "-qm", "Initial file");
    await fs.writeFile(source, "package main\n\nvar Value = 2\n" + longLine);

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
    await post("settings/set", { patch: { gitFileDiffLayout: "unified", wrapLines: true, editorAutoSave: false } });
    const tabs = [
      ["source", "editor", "main.go", "main.go"],
      ["all-changes", "diff", "file:diff:all:HEAD::main.go", "All changes"],
      ["history", "diff", "file:diff:commit:HEAD::main.go", "Historical"],
      ["legacy", "diff", "file:diff:unstaged::main.go", "Legacy unstaged"],
    ].map(([id, contentType, entityId, label], sortOrder) => ({
      id,
      contentType,
      entityId,
      worktreeId: ws.id,
      groupId: "main",
      createdAt: Date.now(),
      label,
      sortOrder,
    }));
    await post("workspace/layout/set", {
      workspaceId: ws.id,
      layout: {
        tabs,
        root: { type: "leaf", groupId: "main" },
        groups: [{ id: "main", worktreeId: ws.id, activeTabId: "source", tabOrder: tabs.map((tab) => tab.id) }],
        activeGroupId: "main",
      },
    });

    browser = await (process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium).launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: "en-US" });
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(preview.url + "/#screen=workspaces&ws=" + ws.id + "&tab=source");
    await page.locator('.file-editor:visible').waitFor();
    await page.getByLabel("Git", { exact: true }).click();
    const row = page.locator('.right-sidebar .rs-row[data-file="main.go"]');
    await row.locator(".rs-path").click();
    const diff = page.locator('.file-editor[data-file-diff="main.go"]:visible');
    assert.equal(await diff.getAttribute("data-editable"), "true");
    await diff.locator(".modified .view-lines").last().waitFor();
    await diff.getByRole("button", { name: "Switch to side-by-side diff" }).waitFor();
    await diff.locator(".modified .line-insert").first().waitFor();
    const focusChangedLine = (pane) => pane.locator(".modified .view-lines .view-line")
      .filter({ hasText: "var Value = 2" }).click({ position: { x: 18, y: 8 } });
    await focusChangedLine(diff);
    const modifier = await page.evaluate(() => navigator.platform.includes("Mac")) ? "Meta" : "Control";
    const endOfFile = modifier === "Meta" ? "Meta+ArrowDown" : "Control+End";
    await page.keyboard.press(modifier + "+Shift+a");
    await diff.getByLabel("Review note", {exact: true}).press("Escape");
    await focusChangedLine(diff);
    await page.keyboard.press(endOfFile);
    await page.keyboard.insertText("\nvar Added = true");
    await diff.locator(".modified .view-line").filter({ hasText: "var Added = true" }).last().waitFor();
    const mounted = await diff.locator(".monaco-diff-editor").elementHandle();
    await diff.getByRole("button", { name: "Switch to side-by-side diff" }).click();
    for (const side of ["original", "modified"]) {
      const wrapped = diff.locator("." + side + " .view-lines .view-line:visible").filter({ hasText: "long text" });
      await wrapped.nth(1).waitFor();
    }
    await diff.getByRole("button", { name: "Switch to inline diff" }).click();
    assert.ok(await mounted.evaluate((el) => el.isConnected));
    await diff.locator(".modified .view-lines .view-line").filter({ hasText: "var Added = true" }).waitFor();
    assert.doesNotMatch(await fs.readFile(source, "utf8"), /Added = true/);
    await diff.getByRole("button", { name: "Save", exact: true }).click();
    await diff.getByRole("button", { name: "Save", exact: true }).waitFor({ state: "hidden" });
    assert.match(await fs.readFile(source, "utf8"), /Added = true/);

    await focusChangedLine(diff);
    await page.keyboard.press(endOfFile);
    await page.keyboard.insertText("\nvar Protected = true");
    await fs.appendFile(source, "external update\n");
    await diff.getByRole("button", { name: "Save", exact: true }).click();
    await diff.getByText("File changed on disk", { exact: true }).waitFor();
    assert.match(await fs.readFile(source, "utf8"), /external update/);
    await diff.getByRole("button", { name: "Keep mine" }).click();
    await diff.getByRole("button", { name: "Save", exact: true }).click();
    await diff.getByRole("button", { name: "Save", exact: true }).waitFor({ state: "hidden" });
    const saved = await fs.readFile(source, "utf8");
    assert.match(saved, /^var Value = 2$/m);
    assert.match(saved, /^var Added = true$/m);
    assert.match(saved, /^var Protected = true$/m);
    assert.doesNotMatch(saved, /external update/);
    await page.locator('.workspace-tab[data-tab-id="all-changes"]').getByRole("tab", { name: "main.go", exact: true }).click();
    const allDiff = page.locator('.file-editor[data-file-diff="main.go"]:visible');
    await allDiff.locator(".modified .view-lines").last().waitFor();
    await focusChangedLine(allDiff);
    await page.keyboard.press(endOfFile);
    await page.keyboard.insertText("\nvar AllScope = true");
    await allDiff.locator(".modified .view-line").filter({ hasText: "var AllScope = true" }).last().waitFor();
    await allDiff.getByRole("button", { name: "Save", exact: true }).click();
    await allDiff.getByRole("button", { name: "Save", exact: true }).waitFor({ state: "hidden" });
    assert.match(await fs.readFile(source, "utf8"), /^var AllScope = true$/m);
    await allDiff.getByRole("button", { name: "Switch to side-by-side diff" }).click();
    await allDiff.getByRole("button", { name: "Switch to inline diff" }).waitFor();
    for (let i = 0; i < 40 && (await post("settings/get", {})).gitFileDiffLayout !== "split"; i++)
      await page.waitForTimeout(100);
    assert.equal((await post("settings/get", {})).gitFileDiffLayout, "split");
    await page.goto(page.url());
    const persistedDiff = page.locator('.file-editor[data-file-diff="main.go"]:visible');
    await persistedDiff.getByRole("button", { name: "Switch to inline diff" }).waitFor();
    await persistedDiff.getByRole("button", { name: "Switch to inline diff" }).click();
    await persistedDiff.getByRole("button", { name: "Switch to side-by-side diff" }).waitFor();
    await page.locator('.workspace-tab[data-tab-id="history"]').getByRole("tab", { name: "main.go", exact: true }).click();
    const historyDiff = page.locator('.file-editor[data-file-diff="main.go"]:visible');
    await historyDiff.locator(".modified .view-lines").last().waitFor();
    assert.equal(await historyDiff.getByRole("button", { name: "Save", exact: true }).count(), 0);
    await page.locator('.workspace-tab[data-active="true"] .tab-close').click();
    await page.locator('.workspace-tab[data-tab-id="legacy"]').getByRole("tab", { name: "main.go", exact: true }).click();
    const legacyDiff = page.locator('.file-editor[data-file-diff="main.go"]:visible');
    await legacyDiff.locator(".modified .view-lines").last().waitFor();
    assert.equal(await legacyDiff.getByRole("button", { name: "Save", exact: true }).count(), 0);
    await page.locator('.workspace-tab[data-active="true"] .tab-close').click();
    await page.locator('.workspace-tab[data-tab-id="all-changes"]').getByRole("tab", { name: "main.go", exact: true }).click();
    await page.locator('.workspace-tab[data-active="true"] .tab-close').click();
    await row.locator(".rs-path").click();
    const workingDiff = page.locator('.file-editor[data-file-diff="main.go"]:visible');
    await workingDiff.locator(".modified .view-lines").last().waitFor();
    await focusChangedLine(workingDiff);
    await page.keyboard.press(endOfFile);
    await page.keyboard.insertText("\nvar CloseGuard = true");
    await workingDiff.locator(".modified .view-line").filter({ hasText: "var CloseGuard = true" }).last().waitFor();
    await page.locator('.workspace-tab[data-kind="editor"] [aria-label="Unsaved changes"]').waitFor();
    await page.locator('.workspace-tab[data-kind="diff"][data-active="true"] [aria-label="Unsaved changes"]').waitFor();
    await page.locator('.workspace-tab[data-kind="diff"][data-active="true"][data-preview="false"]').waitFor();
    await page.locator('.workspace-tab[data-kind="editor"] .tab-close').click();
    await page.locator('.workspace-tab[data-kind="editor"]').waitFor({ state: "detached" });
    assert.equal(await page.getByText("Discard unsaved changes?", { exact: true }).count(), 0);
    await page.locator('.workspace-tab[data-kind="diff"][data-active="true"] .tab-close').click();
    await page.getByText("Discard unsaved changes?", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await workingDiff.getByRole("button", { name: "Save", exact: true }).click();
    await workingDiff.getByRole("button", { name: "Save", exact: true }).waitFor({ state: "hidden" });
    assert.match(await fs.readFile(source, "utf8"), /^var CloseGuard = true$/m);
    await page.getByRole("button", { name: "View all", exact: true }).first().click();
    const allSection = page.locator('.combined-diff:visible .diff-section').filter({ has: page.getByText("main.go", { exact: true }) });
    await allSection.getAttribute("data-editable").then((value) => assert.equal(value, "true"));
    await allSection.locator(".modified .view-lines").last().waitFor();
    await focusChangedLine(allSection);
    await page.keyboard.press(endOfFile);
    await page.keyboard.insertText("\nvar Aggregate = true");
    const activeTab = page.locator('.workspace-tab[data-active="true"]');
    await activeTab.getByLabel("Unsaved changes").waitFor();
    const workingLabel = await activeTab.getByRole("tab").getAttribute("aria-label");
    await page.locator(".combined-diff:visible").getByRole("button", { name: "Diff options" }).click();
    await page.getByRole("combobox", { name: "Comparison", exact: true }).click();
    await page.getByRole("option", { name: "staged", exact: true }).click();
    await activeTab.getByRole("tab", { name: "Staged", exact: true }).waitFor();
    assert.equal(await activeTab.getByLabel("Unsaved changes").count(), 0);
    await page.getByRole("tab", { name: workingLabel, exact: true }).click();
    await activeTab.getByLabel("Unsaved changes").waitFor();
    await activeTab.getByRole("tab").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Pin", exact: true }).click();
    await page.mouse.move(900, 600);
    await focusChangedLine(allSection);
    const unsaved = activeTab.getByLabel("Unsaved changes");
    const pin = activeTab.getByLabel("Pinned", { exact: true });
    await unsaved.waitFor();
    await pin.waitFor();
    const markBounds = await unsaved.boundingBox();
    assert.ok(markBounds.x + markBounds.width < (await pin.boundingBox()).x);
    await allSection.locator(".modified .view-line").filter({ hasText: "var Aggregate = true" }).last().waitFor();
    await allSection.getByRole("button", { name: "Save", exact: true }).click();
    await allSection.getByRole("button", { name: "Save", exact: true }).waitFor({ state: "hidden" });
    await unsaved.waitFor({ state: "detached" });
    assert.match(await fs.readFile(source, "utf8"), /^var Aggregate = true$/m);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
