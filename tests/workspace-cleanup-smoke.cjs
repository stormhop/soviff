const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const playwright = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke() {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "soviff-cleanup-home-"));
  const browser =
    await playwright[process.env.REVIEW_BROWSER || "chromium"].launch();
  let preview;
  try {
    preview = await startTempPreview("soviff-cleanup-", {
      ...process.env,
      HOME: home,
      CODEX_HOME: path.join(home, "codex"),
      CLAUDE_CONFIG_DIR: path.join(home, "claude"),
    });
    const repo = path.join(preview.dir, "notebook");
    execFileSync("git", ["init", "-q", "-b", "main", repo]);
    await fs.writeFile(path.join(repo, ".gitignore"), ".env.local\n");
    execFileSync("git", ["-C", repo, "add", ".gitignore"]);
    execFileSync("git", [
      "-C",
      repo,
      "-c",
      "user.name=Smoke",
      "-c",
      "user.email=smoke@example.test",
      "commit",
      "-qm",
      "Initial files",
    ]);
    const page = await browser.newPage({
      locale: "en-US",
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });
    const post = async (route, data = {}) => {
      const res = await page.request.post(preview.url + "/api/" + route, {
        data,
      });
      assert.ok(res.ok(), await res.text());
      return res.json();
    };
    const project = await post("project/add", { path: repo });
    await post("project/update", {
      id: project.id,
      patch: { worktreeBasePath: path.join(preview.dir, "worktrees") },
    });
    const [primary] = await post("workspaces/list");
    const targets = [];
    for (const name of ["Update parser", "Release notes", "Icon spacing"]) {
      const w = await post("workspace/create", {
        name,
        projectId: project.id,
        runSetup: "skip",
      });
      targets.push(w);
    }
    await page.goto(preview.url + "/#screen=workspaces&ws=" + primary.id);
    const [dirty, clean] = targets;
    await page.waitForFunction(async () => {
      const r = await fetch("/api/workspaces/list", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      return (await r.json()).every((w) => w.setupState === "ready");
    });
    execFileSync("git", [
      "-C",
      dirty.path,
      "-c",
      "user.name=Smoke",
      "-c",
      "user.email=smoke@example.test",
      "commit",
      "--allow-empty",
      "-qm",
      "Unmerged work",
    ]);
    await fs.writeFile(
      path.join(dirty.path, "parser.ts"),
      "export const changed = true;\n",
    );
    await fs.writeFile(path.join(dirty.path, ".env.local"), "MODE=preview\n");
    const shotDir = process.env.REVIEW_SCREENSHOTS;
    async function shots(name) {
      if (!shotDir) return;
      await fs.mkdir(shotDir, { recursive: true });
      for (const [width, height] of [
        [1440, 900],
        [1180, 800],
      ]) {
        await page.setViewportSize({ width, height });
        for (const theme of ["dark", "light"]) {
          await post("settings/set", { patch: { themeMode: theme } });
          await page.waitForFunction(
            (dark) =>
              document.documentElement.classList.contains("dark") === dark,
            theme === "dark",
          );
          await page.screenshot({
            path: path.join(shotDir, name + "-" + theme + "-" + width + ".png"),
            animations: "disabled",
          });
        }
      }
    }
    async function findCommand(title) {
      await page.keyboard.press("Meta+k");
      const palette = page.getByRole("dialog", { name: "Command palette" });
      await palette.getByRole("combobox").fill(title);
      return palette.getByRole("option", { name: new RegExp(title) });
    }
    assert.equal(await (await findCommand("Delete Worktree")).count(), 0);
    await page.keyboard.press("Escape");
    const board = page.getByRole("region", { name: "Workspace board", exact: true });
    await (await findCommand("Toggle Workspace Board")).click();
    await board.waitFor();
    await (await findCommand("Toggle Workspace Board")).click();
    await board.waitFor({ state: "hidden" });
    await page.waitForURL((url) => url.hash.includes(primary.id));
    await (await findCommand("Show Chats")).click();
    await page.getByLabel("Search chats").waitFor();
    await page.getByRole("button", { name: "Projects", exact: true }).first().click();
    await page.getByRole("button", { name: "Filter workspace visibility" }).click();
    await page.getByRole("menuitemcheckbox", { name: "Workspace details" }).click();
    await page
      .locator('[data-card="' + clean.id + '"]')
      .click({ button: "right" });
    await page.getByRole("menuitem", { name: "Archive", exact: true }).click();
    const archive = page.getByRole("dialog", {
      name: "Archive " + clean.displayName + "?",
    });
    await archive
      .getByRole("button", { name: "Archive", exact: true })
      .click()
      .catch(async (error) => {
        throw new Error((await archive.textContent()) + "\n" + error.message);
      });
    await archive.waitFor({ state: "hidden" });
    assert.equal(
      await fs.stat(clean.path).then(
        () => true,
        () => false,
      ),
      false,
    );
    await page.goto(preview.url + "/#screen=settings&sec=workspace-cleanup");
    await page
      .getByRole("button", { name: "Preview", exact: true })
      .click();
    const rules = page.getByRole("dialog", { name: "Preview cleanup" });
    await rules.getByText("No matching workspaces").waitFor();
    await rules.getByRole("button", { name: "Close", exact: true }).click();
    await page.getByRole("button", { name: "Clean up workspaces…" }).click();
    const archived = page.getByRole("dialog", { name: "Clean up workspaces" });
    await archived.getByLabel("Add filter").click();
    await page.getByRole("option", { name: "Archived", exact: true }).click();
    await archived
      .getByRole("button", { name: "Restore", exact: true })
      .click();
    await archived.getByText("No matching workspaces").waitFor();
    assert.ok((await fs.stat(clean.path)).isDirectory());
    await archived.getByRole("button", { name: "Close", exact: true }).click();
    await page.goto(preview.url + "/#screen=workspaces&ws=" + primary.id);
    await page.goto(preview.url + "/#screen=workspaces&ws=" + clean.id);
    await page.locator('[data-worktree-card-active="primary"]').locator('[data-card="' + clean.id + '"]').waitFor();
    await (await findCommand("Delete Worktree")).click();
    let dialog = page.getByRole("dialog", {
      name: "Delete " + clean.displayName + "?",
    });
    await dialog.waitFor();
    await shots("delete");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await page.locator('[data-card="' + dirty.id + '"]').hover();
    await page.keyboard.press("Meta+Shift+Backspace");
    dialog = page.getByRole("dialog", {
      name: "Delete " + dirty.displayName + "?",
    });
    await dialog.getByRole("button", { name: "Show details" }).click();
    await dialog.getByText("parser.ts", { exact: true }).waitFor();
    await shots("delete-losses");
    await dialog.getByRole("button", { name: "Delete", exact: true }).click();
    await dialog
      .getByRole("button", { name: "Force delete", exact: true })
      .click();
    await dialog.waitFor({ state: "hidden" });
    assert.equal(
      await fs.stat(dirty.path).then(
        () => true,
        () => false,
      ),
      false,
    );
    await page.getByRole("button", { name: /Review 1 Branch/ }).click();
    const preserved = page.getByRole("dialog", { name: "Preserved branches" });
    await preserved.getByText(dirty.branch, { exact: false }).first().waitFor();
    await preserved.getByRole("button", { name: "Done" }).click();
    execFileSync("git", [
      "-C",
      repo,
      "show-ref",
      "--verify",
      "refs/heads/" + dirty.branch,
    ]);
    await page.goto(preview.url + "/#screen=settings&sec=workspace-cleanup");
    await page.getByRole("button", { name: "Clean up workspaces…" }).click();
    dialog = page.getByRole("dialog", {
      name: "Clean up workspaces",
      exact: true,
    });
    await dialog.getByLabel("Add filter").click();
    await page.getByRole("option", { name: "Nothing left to lose", exact: true }).click();
    await dialog.getByRole("button", { name: "Scan workspace sizes" }).click();
    await dialog
      .getByRole("button", { name: "Scan workspace sizes" })
      .waitFor();
    assert.equal(await dialog.getByRole("alert").count(), 0);
    await dialog.getByLabel("Select visible workspaces").check();
    await shots("cleanup");
    await dialog.getByRole("button", { name: "Delete 2 selected" }).click();
    dialog = page.getByRole("dialog", { name: "Delete 2 workspaces?" });
    await dialog.getByRole("button", { name: "Delete", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
    assert.deepEqual(
      (await post("workspaces/list")).map((w) => w.id),
      [primary.id],
    );
    await post("settings/set", { patch: { uiLanguage: "ru" } });
    await page.goto(preview.url + "/#screen=workspaces&ws=" + primary.id);
    await page.reload();
    await page.getByRole("button", { name: /Диспетчер ресурсов/ }).first().click();
    const resources = page.getByRole("dialog", { name: "Диспетчер ресурсов" });
    await resources.getByRole("button", { name: "Сканировать", exact: true }).click();
    await resources.getByText("удалять нечего").waitFor();
    await shots("workspace-size-ru");
    await resources.getByRole("button", { name: /Очистить рабочие пространства/ }).click();
    dialog = page.getByRole("dialog", { name: "Очистить рабочие пространства" });
    await dialog.getByText("Дополнительных worktree для удаления нет").waitFor();
    await shots("cleanup-empty-ru");
    console.log("Workspace cleanup smoke passed");
  } finally {
    await browser.close();
    await preview?.close();
    await fs.rm(home, { recursive: true, force: true });
  }
}
smoke().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
