const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-scratchpad-");
  let browser;
  try {
    const repo = path.join(preview.dir, "project");
    execFileSync("git", ["init", "-b", "main", "-q", repo]);
    execFileSync("git", ["-C", repo, "config", "user.name", "Soviff"]);
    execFileSync("git", ["-C", repo, "config", "user.email", "releases@soviff.dev"]);
    await fs.writeFile(path.join(repo, "README.md"), "# Project\n");
    execFileSync("git", ["-C", repo, "add", "."]);
    execFileSync("git", ["-C", repo, "commit", "-qm", "Init"]);

    browser = await chromium.launch();
    const page = await browser.newPage({
      locale: "en-US",
      viewport: { width: 1440, height: 900 },
    });
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));

    const post = async (op, data) => {
      const r = await page.request.post(preview.url + "/api/" + op, { data });
      assert.equal(r.status(), 200, await r.text());
      return r.json();
    };

    const project = await post("project/add", { path: repo });
    const [ws] = await post("workspaces/list", { projectId: project.id });
    const mainChat = await post("chat/create", { workspaceId: ws.id, title: "Main project chat" });

    await page.goto(preview.url + "/#screen=workspaces&ws=" + ws.id + "&tab=chat:" + mainChat.id);
    await page.getByRole("button", { name: "Toggle scratchpad" }).waitFor();

    const hashBefore = await page.evaluate(() => location.hash);
    await page.getByRole("button", { name: "Toggle scratchpad" }).click();

    const dialog = page.getByRole("dialog", { name: "Scratchpad" });
    await dialog.waitFor();

    if (process.env.SCRATCHPAD_SHOTS) {
      await fs.mkdir(process.env.SCRATCHPAD_SHOTS, { recursive: true });
      await post("settings/set", { patch: { themeMode: "dark" } });
      await page.waitForTimeout(200);
      await page.screenshot({ path: path.join(process.env.SCRATCHPAD_SHOTS, "scratchpad-empty-dark.png") });
    }

    await dialog.getByRole("option", { name: /New chat/ }).click();
    await dialog.locator('.workspace-tab[data-kind="agent-session"]').waitFor();

    await dialog.getByRole("button", { name: "New note" }).click();
    await dialog.locator(".workspace-tab", { hasText: "note.md" }).waitFor();

    await dialog.getByRole("button", { name: "Scratchpad files" }).click();
    await dialog.getByRole("complementary", { name: "Scratchpad files" }).getByRole("button", { name: "note.md" }).waitFor();

    if (process.env.SCRATCHPAD_SHOTS) {
      await fs.mkdir(process.env.SCRATCHPAD_SHOTS, { recursive: true });
      await post("settings/set", { patch: { themeMode: "dark" } });
      await page.waitForTimeout(200);
      await page.screenshot({ path: path.join(process.env.SCRATCHPAD_SHOTS, "scratchpad-dark-en.png") });
      await post("settings/set", { patch: { themeMode: "light" } });
      const ruPage = await browser.newPage({
        locale: "ru-RU",
        viewport: { width: 1440, height: 900 },
      });
      ruPage.setDefaultTimeout(12000);
      await ruPage.goto(preview.url + "/#screen=workspaces&ws=" + ws.id + "&tab=chat:" + mainChat.id);
      await ruPage.getByRole("button", { name: "Показать или скрыть скратчпад" }).click();
      await ruPage.getByRole("dialog", { name: "Скратчпад" }).waitFor();
      await ruPage.screenshot({ path: path.join(process.env.SCRATCHPAD_SHOTS, "scratchpad-light-ru.png") });
      await ruPage.close();
      await post("settings/set", { patch: { themeMode: "dark" } });
    }

    assert.equal(await page.evaluate(() => location.hash), hashBefore);
    const listedProjects = await post("projects/list", {});
    assert.equal(listedProjects.length, 1);

    await dialog.getByRole("button", { name: "Close scratchpad" }).click();
    await dialog.waitFor({ state: "hidden" });

    await page.getByRole("button", { name: "Toggle scratchpad" }).click();
    await dialog.waitFor({ state: "visible" });
    await dialog.locator(".workspace-tab", { hasText: "note.md" }).waitFor();

    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch((e) => {
  console.error(e);
  process.exit(1);
});
