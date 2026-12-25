const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs/promises");
const path = require("node:path");
const engines = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-diff-notes-");
  const engine = process.env.REVIEW_BROWSER || "chromium";
  let browser;
  try {
    const repo = path.join(preview.dir, "repo");
    await fs.mkdir(repo);
    const git = (...args) => execFileSync("git", ["-C", repo, ...args]);
    git("init", "-q");
    for (const size of [16, 32]) {
      const code = Array.from({ length: 1800 }, (_, i) =>
        i === 6 ? "const secret = randomBytes(" + size + ");" : "export const entry" + i + " = " + i + ";",
      ).join("\n");
      await fs.writeFile(path.join(repo, "auth.ts"), code);
      for (let i = 0; i < 30; i++) await fs.writeFile(path.join(repo, "more-" + i + ".ts"), code.slice(0, 800));
      if (size === 16) {
        git("add", ".");
        git("-c", "user.name=Review", "-c", "user.email=review@example.test", "commit", "-qm", "Initial files");
      }
    }
    await fs.writeFile(path.join(repo, "policy.ts"), [
      'import { RetryPolicy, retry, MAX_RETRIES } from "./policy-base";',
      "const policy: RetryPolicy = retry(3);",
      "",
    ].join("\n"));
    const post = async (endpoint, data) => {
      const response = await fetch(preview.url + "/api/" + endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      if (!response.ok) throw new Error(await response.text());
      return response.json();
    };
    const project = await post("project/add", { path: repo });
    const [ws] = await post("workspaces/list", { projectId: project.id });
    await post("settings/set", { patch: {
      uiLanguage: "en", themeMode: "dark", darkTheme: "catppuccin-mocha", gitFileDiffLayout: "unified",
      gitFileDiffLayout: "unified", collapseUnchanged: false, editorAutoSave: false,
    } });
    const tabs = [
      ["single", "file:diff:working::auth.ts", "auth.ts"],
      ["all", "diff:working", "All changes"],
      ["new-file", "file:diff:working::policy.ts", "policy.ts"],
    ].map(([id, entityId, label], sortOrder) => ({
      id, entityId, label, sortOrder, worktreeId: ws.id, groupId: "main", contentType: "diff", createdAt: Date.now(),
    }));
    await post("workspace/layout/set", {
      workspaceId: ws.id,
      layout: {
        tabs,
        root: { type: "leaf", groupId: "main" },
        groups: [{ id: "main", worktreeId: ws.id, activeTabId: "single", tabOrder: tabs.map((tab) => tab.id) }],
        activeGroupId: "main",
      },
    });
    browser = await engines[engine].launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(10000);
    const errors = [];
    const reads = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (request) => {
      if (/\/api\/(fs\/read|diff\/section)$/.test(request.url()) && request.postDataJSON().path === "auth.ts")
        reads.push(request.url().split("/api/")[1]);
    });
    await page.goto(preview.url + "/#screen=workspaces&ws=" + ws.id + "&tab=single");
    const file = page.locator('[data-file-diff="auth.ts"]:visible');
    const line = (pane, text, side = "modified") =>
      pane.locator("." + side + " .view-line").filter({ hasText: text }).last();
    const button = (pane, name) => pane.getByRole("button", { name, exact: true });
    const input = (pane) => pane.getByLabel("Review note", { exact: true });
    const settle = () => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const plus = async (pane, text, side = "modified") => {
      const row = line(pane, text, side);
      await row.waitFor();
      const bounds = await row.boundingBox();
      await page.mouse.move(bounds.x + 30, bounds.y + bounds.height / 2);
      const add = pane.locator("." + side + " .diff-add-note-btn");
      await add.waitFor();
      return add;
    };
    const aligned = async (pane, text) => {
      await input(pane).waitFor();
      await settle();
      const row = await line(pane, text).boundingBox();
      const card = await pane.locator(".diff-note-draft").boundingBox();
      assert.ok(card.width <= 420 && Math.abs(card.y - row.y - row.height - 4) <= 1, JSON.stringify({ row, card }));
      assert.ok(await input(pane).evaluate((el) => el === document.activeElement));
    };
    const nearBottom = async (pane, viewport) => {
      const row = await pane.evaluate((el, edge) => {
        const rows = [...el.querySelectorAll(".modified .view-line")];
        return rows.filter((item) => item.getBoundingClientRect().bottom <= edge - 6)
          .at(-1)?.textContent.match(/entry\d+/)?.[0];
      }, viewport.y + viewport.height);
      assert.ok(row);
      await (await plus(pane, row + " =")).click();
      await aligned(pane, row + " =");
      const card = await pane.locator(".diff-note-draft").boundingBox();
      assert.ok(card.y + card.height <= viewport.y + viewport.height, JSON.stringify({ card, viewport }));
      await input(pane).press("Escape");
      await input(pane).waitFor({ state: "detached" });
    };
    const expectSyntax = async (color) => page.waitForFunction((wanted) => {
      const calls = [...document.querySelectorAll("[data-file-diff] .modified .view-line span span")]
        .filter((el) => el.textContent === "randomBytes");
      return calls.length === 2 && calls.every((el) => getComputedStyle(el).color === wanted);
    }, color);
    await expectSyntax("rgb(137, 180, 250)");
    await post("settings/set", { patch: { darkTheme: "dark" } });
    await expectSyntax("rgb(220, 220, 170)");
    assert.deepEqual(reads, ["diff/section"]);
    const surface = await file.locator(".editor-surface").boundingBox();
    const steady = async (text, side) => {
      const row = await line(file, text).boundingBox();
      const seen = new Set();
      for (let x = surface.x + 4; x < surface.x + 160; x += 4) {
        await page.mouse.move(x, row.y + row.height / 2);
        const shown = await file.locator(".diff-add-note-btn:visible").evaluateAll(buttons => buttons.map(button => {
          const { left, top } = button.getBoundingClientRect();
          return [button.closest(".editor.original") ? "original" : "modified", Math.round(left), Math.round(top)].join();
        }));
        assert.equal(shown.length, 1, text + " at " + (x - surface.x));
        seen.add(shown[0]);
      }
      assert.equal(seen.size, 1, [...seen].join(" "));
      const [found, left, top] = [...seen][0].split(",");
      assert.equal(found, side);
      assert.ok(Math.abs(Number(top) + 9 - row.y - row.height / 2) <= 2, text);
      return left;
    };
    const left = await steady("entry3 =", "modified");
    assert.equal(await steady("randomBytes(32)", "modified"), left);
    assert.equal(await steady("randomBytes(16)", "original"), left);
    await (await plus(file, "randomBytes(32)")).click();
    await aligned(file, "randomBytes(32)");
    const draft = input(file);
    await file.getByText("Line 7", { exact: true }).waitFor();
    assert.ok(await button(file, "Add note").isDisabled());
    await draft.press("Enter");
    assert.equal(await draft.inputValue(), "");
    await page.keyboard.insertText("Keep this");
    await draft.press("Shift+Enter");
    await page.keyboard.insertText("draft");
    await (await plus(file, "entry10 =")).click();
    await aligned(file, "entry10 =");
    assert.equal(await draft.inputValue(), "Keep this\ndraft");
    await draft.fill("long\n".repeat(40));
    await settle();
    assert.equal((await draft.boundingBox()).height, 240);
    await draft.fill("short");
    await settle();
    assert.equal((await draft.boundingBox()).height, 60);
    await button(file, "Cancel").click();
    await draft.waitFor({ state: "detached" });
    await settle();
    const start = await (await plus(file, "entry10 =")).boundingBox();
    const end = await line(file, "entry13 =").boundingBox();
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
    await page.mouse.down();
    await page.mouse.move(start.x + 10, end.y + end.height / 2, { steps: 4 });
    await page.mouse.up();
    await aligned(file, "entry13 =");
    await file.getByText("Lines 11–14", { exact: true }).waitFor();
    await draft.fill("Range comment");
    await page.route("**/api/diff/comment", (route) => route.fulfill({ status: 500, body: "Save failed" }), { times: 1 });
    await draft.press("Enter");
    await file.locator(".diff-note-draft [role=alert]").waitFor();
    assert.equal(await draft.inputValue(), "Range comment");
    await draft.press("Control+Enter");
    const card = file.locator("[data-note-id]");
    await card.getByText("Range comment", { exact: true }).waitFor();
    await draft.waitFor({ state: "detached" });
    const notes = () => post("diff/comments", { workspaceId: ws.id, entityId: "diff:working" });
    const saved = await notes();
    assert.equal(saved.length, 1);
    assert.deepEqual([saved[0].side, saved[0].start, saved[0].end], ["modified", 11, 14]);
    await button(card, "Reply").click();
    await draft.fill("Reply text");
    await button(file.locator(".diff-note-draft"), "Reply").click();
    await card.getByText("Reply: Reply text").waitFor();
    await button(card, "Resolve").click();
    await button(card, "Reopen").click();
    await card.getByText("Range comment", { exact: true }).waitFor();
    await button(card, "Delete").click();
    await card.waitFor({ state: "detached" });
    await post("settings/set", { patch: { themeMode: "light" } });
    await expectSyntax("rgb(121, 94, 38)");
    await nearBottom(file, await file.locator(".modified .monaco-editor").boundingBox());
    await page.keyboard.press(process.platform === "darwin" ? "Meta+ArrowUp" : "Control+Home");
    await line(file, "entry0 =").waitFor();
    await settle();
    const singleEditor = await file.locator(".monaco-diff-editor").elementHandle();
    await button(file, "Switch to side-by-side diff").click();
    await (await plus(file, "randomBytes(16)", "original")).click();
    await file.locator(".original .diff-note-draft").waitFor();
    assert.ok(await singleEditor.evaluate((el) => el.isConnected));
    await draft.fill("Old value");
    await button(file, "Add note").click();
    await file.locator(".original [data-note-id]").waitFor();
    assert.equal((await notes())[0].side, "original");
    await button(file, "Switch to inline diff").click();
    await file.locator(".modified [data-note-id]").waitFor();
    assert.ok(await singleEditor.evaluate((el) => el.isConnected));
    await line(file, "randomBytes(16)").waitFor();
    await settle();
    const removed = await line(file, "randomBytes(16)").boundingBox();
    assert.ok(Math.abs((await card.boundingBox()).y - removed.y - removed.height - 4) <= 1);
    await button(card, "Delete").click();
    await card.waitFor({ state: "detached" });
    await page.getByRole("tab", { name: "All changes", exact: true }).click();
    const all = page.locator(".combined-diff:visible");
    const scroll = all.locator(".diff-scroll");
    const first = all.locator(".diff-section").filter({ hasText: "auth.ts" });
    await first.locator(".modified .line-insert").first().waitFor();
    await (await plus(first, "randomBytes(32)")).click();
    await aligned(first, "randomBytes(32)");
    assert.equal(await scroll.evaluate((el) => el.scrollTop), 0);
    await input(first).fill("Pending note");
    const mounted = await first.locator(".monaco-diff-editor").elementHandle();
    for (const setting of ["Whitespace", "Word wrap", "Word wrap"]) {
      await button(all, setting).click();
      assert.equal(await input(first).inputValue(), "Pending note");
      assert.ok(await mounted.evaluate((el) => el.isConnected));
    }
    await scroll.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await first.waitFor({ state: "detached" });
    await scroll.evaluate((el) => { el.scrollTop = 0; });
    await input(first).waitFor();
    assert.equal(await input(first).inputValue(), "Pending note");
    await input(first).press("Escape");
    await input(first).waitFor({ state: "detached" });
    await nearBottom(first, await scroll.boundingBox());
    await scroll.evaluate((el) => { el.scrollTop = 0; });
    await settle();
    await (await plus(first, "entry3 =")).click();
    await input(first).waitFor();
    await line(first, "entry1 =").click({ position: { x: 25, y: 8 } });
    await input(first).waitFor({ state: "detached" });
    const dragButton = await (await plus(first, "entry10 =")).boundingBox();
    const viewport = await scroll.boundingBox();
    await page.mouse.move(dragButton.x + 8, dragButton.y + 8);
    await page.mouse.down();
    await page.mouse.move(dragButton.x + 8, viewport.y + viewport.height - 4, { steps: 4 });
    await page.waitForFunction(() => document.querySelector(".diff-scroll").scrollTop > 90);
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await settle();
    assert.equal(await first.locator(".diff-note-draft,.diff-comment-range-highlight").count(), 0);
    assert.deepEqual(await notes(), []);
    await post("settings/set", { patch: { themeMode: "dark", darkTheme: "catppuccin-mocha" } });
    await page.locator('html[data-theme="catppuccin-mocha"]').waitFor();
    const addedTab = page.getByRole("tab", { name: "policy.ts", exact: true });
    await addedTab.click();
    const added = page.locator('[data-file-diff="policy.ts"]:visible .diff-whole-file-added');
    await added.locator(".modified .line-insert").first().waitFor();
    assert.equal(await addedTab.locator(".tab-diff-status").innerText(), "U");
    await page.waitForFunction(() => {
      const tokens = document.querySelectorAll(".diff-whole-file-added .modified .view-lines .view-line span span");
      return [...tokens].some((el) => el.textContent === "retry" && getComputedStyle(el).color === "rgb(137, 180, 250)");
    });
    const palette = await added.evaluate((el) => {
      const tokens = [...el.querySelectorAll(".modified .view-lines .view-line span span")];
      return ["import", "RetryPolicy", "retry", "MAX_RETRIES"].map((word) => {
        const style = getComputedStyle(tokens.find((token) => token.textContent === word));
        return [style.color, style.fontStyle];
      });
    });
    assert.deepEqual(palette, [
      ["rgb(245, 194, 231)", "normal"],
      ["rgb(249, 226, 175)", "normal"],
      ["rgb(156, 220, 254)", "normal"],
      ["rgb(79, 193, 255)", "normal"],
    ]);
    assert.equal(await added.locator(".modified .gutter-insert").first().evaluate((el) =>
      getComputedStyle(el).backgroundColor), "rgba(0, 0, 0, 0)");
    assert.equal(await added.locator(".delete-sign:visible").count(), 0);
    assert.deepEqual(errors, []);
    console.log("Diff note placement, range, retry, actions, syntax and scroll passed", engine);
  } finally {
    await browser?.close();
    await preview.close();
  }
}
smoke().catch((error) => { console.error(error); process.exitCode = 1; });
