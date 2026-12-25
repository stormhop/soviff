const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { openChat, post } = require("./lib/workspace-smoke.cjs");
const playwright = require(process.env.PLAYWRIGHT_MODULE || "playwright");

async function smoke() {
  const preview = await startTempPreview("soviff-deleted-file-");
  const { dir, url } = preview;
  const repo = path.join(dir, "project");
  const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" }).trim();
  let browser;
  try {
    await fs.mkdir(path.join(repo, "docs"), { recursive: true });
    git("init", "-qb", "main");
    git("config", "user.name", "Soviff");
    git("config", "user.email", "releases@soviff.dev");
    await fs.writeFile(path.join(repo, "readme.txt"), "readme\n");
    git("add", ".");
    git("commit", "-qm", "Initial");
    const note = path.join(repo, "docs/note.txt");
    await fs.writeFile(note, "release note\n");
    await post(url, "settings/set", { patch: { uiLanguage: "en", editorAutoSave: false } });
    browser = await playwright[process.env.REVIEW_BROWSER || "chromium"].launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await openChat(page, url, repo);
    const side = page.getByRole("complementary", { name: "Right sidebar" });
    const diff = page.locator('[data-file-diff="docs/note.txt"]:visible');
    const tab = page.getByRole("tab", { name: /note\.txt/ });
    const button = (name) => diff.getByRole("button", { name, exact: true });
    const shot = async (name) => {
      if (!process.env.REVIEW_SCREENSHOTS) return;
      await fs.mkdir(process.env.REVIEW_SCREENSHOTS, { recursive: true });
      await page.screenshot({ path: path.join(process.env.REVIEW_SCREENSHOTS, name + ".png"), animations: "disabled" });
    };
    const clean = async () => {
      const text = await page.locator("body").innerText();
      assert.ok(!/no such file|cannot find the (file|path)|stat \//i.test(text), text);
    };
    const openDiff = async () => {
      await side.locator(`[data-file="docs/note.txt"]`).first().click();
      await diff.locator(".modified .view-line", { hasText: "release note" }).waitFor();
    };
    const stage = async () => {
      await button("More diff actions").click();
      await page.getByRole("menuitem", { name: "Stage file" }).click();
      await page.locator('[data-file-diff="docs/note.txt"]:visible').waitFor();
      for (let i = 0; i < 40 && !git("diff", "--cached", "--name-only"); i++) await page.waitForTimeout(100);
      assert.equal(git("diff", "--cached", "--name-only"), "docs/note.txt");
    };
    const banner = diff.getByRole("status").filter({ hasText: "still staged" });
    await side.getByRole("button", { name: "Git", exact: true }).click();
    await openDiff();
    await stage();
    await fs.rm(note);
    await banner.waitFor();
    await clean();
    await shot("staged-deleted");

    await button("Restore file").click();
    await banner.waitFor({ state: "detached" });
    assert.equal(await fs.readFile(note, "utf8"), "release note\n");

    await fs.rm(note);
    await banner.waitFor();
    await button("Unstage").click();
    await diff.getByText("File deleted", { exact: true }).waitFor();
    assert.equal(git("status", "--porcelain"), "");
    await clean();
    await shot("deleted");
    await button("Close tab").click();
    await tab.waitFor({ state: "detached" });

    await fs.mkdir(path.dirname(note), { recursive: true });
    await fs.writeFile(note, "release note\n");
    await openDiff();
    await diff.locator(".modified .view-line", { hasText: "release note" }).click();
    await page.keyboard.press("End");
    await page.keyboard.type(" draft");
    await button("Save").waitFor();
    await fs.rm(path.dirname(note), { recursive: true });
    await diff.getByText("Your unsaved changes are kept here", { exact: false }).waitFor();
    await diff.locator(".modified .view-line", { hasText: "release note draft" }).waitFor();
    await clean();
    await shot("unsaved");
    await button("Save file again").click();
    await diff.getByText("Your unsaved changes are kept here", { exact: false }).waitFor({ state: "detached" });
    assert.equal(await fs.readFile(note, "utf8"), "release note draft\n");

    await button("Open file").click();
    const file = page.locator(".file-editor:not([data-file-diff]):visible");
    await file.locator(".view-line", { hasText: "release note draft" }).waitFor();
    await fs.rm(note);
    await file.getByText("File deleted from disk", { exact: true }).waitFor();
    await clean();
    await shot("editor");
    await file.getByRole("button", { name: "Close tab", exact: true }).click();
    await file.waitFor({ state: "detached" });

    await page.waitForTimeout(500);
    await page.goto("about:blank");
    await fs.writeFile(note, "release note\n");
    git("add", "docs/note.txt");
    const [workspace] = await post(url, "workspaces/list", { projectId: (await post(url, "projects/list", {}))[0].id });
    const working = {
      id: "working", entityId: "file:diff:working::docs/note.txt", label: "note.txt", contentType: "diff",
      worktreeId: workspace.id, groupId: "main", sortOrder: 0, createdAt: Date.now(),
    };
    await post(url, "workspace/layout/set", {
      workspaceId: workspace.id,
      layout: {
        tabs: [working],
        root: { type: "leaf", groupId: "main" },
        groups: [{ id: "main", worktreeId: workspace.id, activeTabId: "working", tabOrder: ["working"] }],
        activeGroupId: "main",
      },
    });
    await page.goto(url + "/#screen=workspaces&ws=" + workspace.id + "&tab=working");
    await page.locator('[data-file-diff="docs/note.txt"][data-editable="true"]:visible').waitFor();
    await diff.locator(".modified .view-line", { hasText: "release note" }).waitFor();
    await fs.rm(note);
    await banner.waitFor();
    await page.locator('[data-file-diff="docs/note.txt"][data-editable="false"]:visible').waitFor();
    await diff.locator(".modified .view-line", { hasText: "release note" }).waitFor();
    assert.equal(await diff.getByText("No changes in").count(), 0);
    await clean();
    await shot("working");
    assert.deepEqual(errors, []);
    console.log("Deleted file smoke passed");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch((error) => { console.error(error); process.exitCode = 1; });
