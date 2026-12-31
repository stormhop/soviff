const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { post } = require("./lib/workspace-smoke.cjs");

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

async function smoke() {
  const preview = await startTempPreview("soviff-task-jira-", process.env, { fixture: "jira" });
  const { url } = preview;
  const shots = process.env.REVIEW_SCREENSHOTS;
  let browser, page;
  const shot = async (name) => {
    if (shots) await page.screenshot({ animations: "disabled", path: path.join(shots, name + ".png") });
  };
  try {
    const dir = await fs.realpath(preview.dir);
    await post(url, "settings/set", { patch: { uiLanguage: "en", themeMode: "light", generatedChatTitles: false } });
    const spaceId = (await post(url, "settings/get")).spaces[0].id;
    for (const name of ["billing", "orders"]) {
      const repo = path.join(dir, name);
      await fs.mkdir(repo);
      git(repo, "init", "-qb", "main");
      git(repo, "config", "user.name", "Test");
      git(repo, "config", "user.email", "test@example.invalid");
      git(repo, "commit", "-qm", "Initial", "--allow-empty");
      await post(url, "project/add", { path: repo, spaceId });
    }
    browser = await (process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium).launch();
    page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: "en-US", reducedMotion: "reduce" });
    page.setDefaultTimeout(9000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(url + "/#screen=tasks&source=Jira");
    await page.getByRole("option", { name: "Atlas Kanban", exact: true }).click();
    await page.getByRole("button", { name: "Open APP-4120", exact: true }).click();
    const start = page.locator(".jira-page-body").getByRole("button", { name: "Start chat", exact: true });
    await start.click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Several repositories", exact: true }).click();
    await dialog.getByText("New task for APP-4120").waitFor();
    const create = dialog.getByRole("button", { name: "Create task", exact: true });
    assert.equal(await create.isDisabled(), true);
    await dialog.getByText("billing", { exact: true }).click();
    await dialog.getByText("orders", { exact: true }).click();
    await dialog.locator('.task-branches input[placeholder="feature/APP-4120"]').waitFor();
    assert.match(await dialog.locator("textarea").inputValue(), /these repositories/);
    await shot("21-jira-dialog");
    await dialog.getByRole("button", { name: "Open as draft", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    const strip = page.locator(".task-strip:visible");
    await strip.getByRole("tab", { name: "orders" }).waitFor();
    await page.locator("[data-native-chat-prompt-editor]:visible").filter({ hasText: "these repositories" }).waitFor();
    await shot("22-jira-draft");
    const projects = await post(url, "projects/list");
    const task = projects.find((project) => project.task);
    assert.equal(task.task.issueKey, "APP-4120");
    const workspaces = await post(url, "workspaces/list");
    const members = workspaces.filter((workspace) => workspace.taskId === task.id);
    assert.deepEqual(members.map((workspace) => workspace.linkedItems[0].identifier), ["APP-4120", "APP-4120"]);
    await page.getByRole("tab", { name: "Overview" }).click();
    await page.locator(".task-overview:visible").getByRole("button", { name: "APP-4120", exact: true }).click();
    await page.locator(".jira-page-body").waitFor();
    await page.locator(".jira-page-body").getByText(task.displayName).first().waitFor();
    await shot("23-jira-issue");
    assert.deepEqual(errors, []);
    console.log("work tasks Jira smoke passed");
  } catch (error) {
    if (page && shots) await page.screenshot({ path: path.join(shots, "failure-jira.png") }).catch(() => {});
    throw error;
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
