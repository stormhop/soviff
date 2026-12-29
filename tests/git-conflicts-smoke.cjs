const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-conflicts-");
  let browser;
  try {
    browser = await (process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium).launch();
    for (const language of ["ru", "en"]) {
      const ru = language === "ru";
      const theme = ru ? "dark" : "light";
      const repo = path.join(preview.dir, "notes-" + language);
      execFileSync("git", ["init", "-qb", "main", repo]);
      const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", stdio: "pipe" });
      git("config", "user.name", "Workspace");
      git("config", "user.email", "workspace@example.test");
      git("config", "merge.conflictStyle", ru ? "merge" : "diff3");
      const file = "grooming/common/example/grooming.md";
      const write = (target, value) => fs.writeFile(path.join(repo, target), value);
      await fs.mkdir(path.dirname(path.join(repo, file)), { recursive: true });
      const middle = "\n1\n2\n3\n4\n5\n6\n7\n8\n";
      await write("notes.txt", "first" + middle + "last\n");
      git("add", ".");
      git("commit", "-qm", "Start");
      git("switch", "-qc", "incoming");
      await write(file, "# Incoming\n");
      await write("notes.txt", "incoming first" + middle + "incoming last\n");
      git("add", ".");
      git("commit", "-qm", "Incoming");
      git("switch", "-q", "main");
      await fs.mkdir(path.dirname(path.join(repo, file)), { recursive: true });
      await write(file, "# Current\n");
      await write("notes.txt", "current first" + middle + "current last\n");
      git("add", ".");
      git("commit", "-qm", "Current");
      assert.throws(() => git("merge", "incoming"));
      assert.match(git("status", "--short"), /AA grooming/);
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: ru ? "ru-RU" : "en-US", colorScheme: theme });
      page.setDefaultTimeout(15000);
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("response", (response) => {
        if (response.url().endsWith("/api/diff/section") && !response.ok()) errors.push("diff/section " + response.status());
      });
      const post = async (op, data) => {
        const response = await page.request.post(preview.url + "/api/" + op, { data });
        assert.ok(response.ok(), await response.text());
        return response.json();
      };
      await post("settings/set", { patch: { uiLanguage: language, themeMode: theme, editorAutoSave: false, gitFileDiffLayout: ru ? "split" : "unified" } });
      const project = await post("project/add", { path: repo });
      const [ws] = await post("workspaces/list", { projectId: project.id });
      await post("chat/create", { workspaceId: ws.id, title: "Merge" });
      await page.addInitScript((lang) => localStorage.setItem("soviff.uiLanguage", lang), language);
      await page.goto(preview.url + "/#screen=workspaces&ws=" + ws.id);
      const side = page.getByRole("complementary", { name: ru ? "Правая боковая панель" : "Right sidebar" });
      const button = (root, name) => root.getByRole("button", { name, exact: true });
      await button(side, "Git").click();
      const conflicts = side.getByRole("region", { name: ru ? "Конфликты" : "Conflicts", exact: true });
      const row = (name) => conflicts.locator('[data-file="' + name + '"]');
      const next = button(side, ru ? "Продолжить" : "Continue");
      await row(file).locator(".rs-path").click();
      const diff = page.locator("[data-file-diff]:visible");
      const mark = button(diff, ru ? "Отметить как решённый" : "Mark as resolved");
      const accept = button(diff, ru ? "Принять обе" : "Accept both");
      await accept.waitFor();
      await diff.locator(".view-lines").getByText(/Incoming/).first().waitFor();
      assert.equal(await mark.isDisabled(), true);
      assert.equal(await next.isDisabled(), true);
      assert.doesNotMatch(await diff.innerText(), /fatal:|not at stage 0/);
      const shot = async (name) => {
        if (!process.env.REVIEW_SCREENSHOTS) return;
        await page.screenshot({ path: path.join(process.env.REVIEW_SCREENSHOTS, name + "-" + language + "-" + theme + ".png") });
      };
      await shot("add-add");
      await accept.click();
      const currentLine = diff.locator(".modified .view-lines .view-line").filter({ hasText: "Current" }).first();
      await currentLine.click({ position: { x: 16, y: 8 } });
      const modifier = await page.evaluate(() => navigator.platform.includes("Mac")) ? "Meta" : "Control";
      await page.keyboard.press(modifier + "+z");
      await accept.waitFor();
      assert.equal(await mark.isDisabled(), true);
      await accept.click();
      await currentLine.click({ position: { x: 16, y: 8 } });
      await page.keyboard.press(modifier === "Meta" ? "Meta+ArrowRight" : "End");
      await page.keyboard.insertText(" edited");
      await mark.click();
      await row(file).waitFor({ state: "detached" });
      assert.equal(git("show", ":" + file), "# Current edited\n# Incoming\n");
      assert.match(git("ls-files", "-u"), /notes\.txt/);
      assert.equal(await next.isDisabled(), true);
      await button(side, ru ? "Разрешить" : "Resolve").click();
      await button(diff, ru ? "Следующий конфликт" : "Next conflict").click();
      await button(diff, ru ? "Конфликт 2 из 2" : "Conflict 2 of 2").waitFor();
      await shot("two-blocks");
      if (ru) {
        await page.setViewportSize({ width: 1080, height: 720 });
        const toolbar = diff.getByRole("group", { name: "Разрешение конфликтов" });
        assert.ok(await toolbar.evaluate((el) => el.scrollWidth <= el.clientWidth));
        await shot("two-blocks-narrow");
      }
      await button(diff, ru ? "Принять входящую" : "Accept incoming").click();
      assert.equal(await mark.isDisabled(), true);
      await button(diff, ru ? "Принять текущую" : "Accept current").click();
      await mark.click();
      await conflicts.waitFor({ state: "detached" });
      assert.equal(git("ls-files", "-u"), "");
      assert.equal(git("show", ":notes.txt"), "current first" + middle + "incoming last\n");
      await next.click();
      await next.waitFor({ state: "detached" });
      assert.equal(git("status", "--porcelain"), "");
      assert.ok(git("rev-parse", "HEAD^2").trim());
      assert.deepEqual(errors, []);
      console.log(language, theme, "add/add and two-block merge resolved");
      await page.close();
    }
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
