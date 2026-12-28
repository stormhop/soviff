const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const playwright = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { post } = require("./lib/workspace-smoke.cjs");

const source = [
  "# [ABC-12] table-data | Drop withState",
  "",
  "## Goal",
  "",
  "Set `stateInfo { code title }` in the request.",
  "",
  "| Field | Header |",
  "| --- | --- |",
  "| `workflowName` | Name of the workflow |",
  "",
].join("\n");

async function smoke(large = false) {
  const preview = await startTempPreview("soviff-md-diff-");
  let browser;
  try {
    const repo = path.join(preview.dir, "repo");
    await fs.mkdir(repo);
    execFileSync("git", ["init", "-qb", "main", repo]);
    execFileSync("git", ["-C", repo, "-c", "user.name=Review", "-c", "user.email=review@example.test", "commit", "-qm", "Initial", "--allow-empty"]);
    if (large) {
      const entries = Array.from({ length: 25000 }, (_, i) => 'def entry' + (i + 1) + ' = "Line ' + (i + 1) + '"');
      await fs.writeFile(path.join(repo, "Example.gradle"), entries.join("\n"));
    } else await fs.writeFile(path.join(repo, "Guide.md"), source);
    await post(preview.url, "settings/set", {
      patch: { onboarding: { done: true }, uiLanguage: "en", themeMode: "dark", darkTheme: "catppuccin-mocha" },
    });
    const project = await post(preview.url, "project/add", { path: repo });
    const [ws] = await post(preview.url, "workspaces/list", { projectId: project.id });
    const tabs = [{
      id: "changes", contentType: "diff", entityId: "diff:working", label: "Working changes",
      worktreeId: ws.id, groupId: "main", createdAt: Date.now(), sortOrder: 0,
    }];
    await post(preview.url, "workspace/layout/set", {
      workspaceId: ws.id,
      layout: {
        tabs,
        root: { type: "leaf", groupId: "main" },
        groups: [{ id: "main", worktreeId: ws.id, activeTabId: "changes", tabOrder: ["changes"] }],
        activeGroupId: "main",
      },
    });
    browser = await playwright[process.env.REVIEW_BROWSER === "chromium" ? "chromium" : "webkit"].launch();
    const page = await browser.newPage({ viewport: { width: 1300, height: 700 }, colorScheme: "dark" });
    page.setDefaultTimeout(15000);
    await page.goto(preview.url + "/#screen=workspaces&ws=" + ws.id + "&tab=changes");
    const line = (text) => page.locator(".monaco-diff-editor .modified .view-line").filter({ hasText: text }).first();
    const styles = (text) => line(text).evaluate((node) =>
      [...node.querySelectorAll("span span")].map((el) => {
        const style = getComputedStyle(el);
        return { text: el.textContent.replaceAll("\u00a0", " "), color: style.color, weight: style.fontWeight };
      }).filter((part) => part.text.trim()));
    if (large) {
      const load = page.getByRole("button", { name: /Load changes/ });
      await load.or(line("entry1")).first().waitFor();
      if (await load.isVisible()) await load.click();
      for (const n of [1, 25000]) {
        if (n > 1) await page.locator(".diff-scroll").evaluate(el => { el.scrollTop = el.scrollHeight; });
        const key = "entry" + n;
        await line(key).waitFor();
        const until = Date.now() + 7000;
        let colors;
        do {
          colors = new Set((await styles(key)).map(part => part.color));
          if (colors.size >= 3) break;
          await page.waitForTimeout(50);
        } while (Date.now() < until);
        assert.ok(colors.size >= 3, "Missing Gradle syntax on line " + n);
      }
      if (process.env.SMOKE_SHOTS) await page.screenshot({ path: path.join(process.env.SMOKE_SHOTS, "local-25000.png") });
      console.log("Gradle diff colors on the first and last of 25,000 lines passed");
      return;
    }
    await line("Goal").waitFor();
    const blue = "rgb(86, 156, 214)";
    const deadline = Date.now() + 10000;
    let heading;
    do {
      heading = await styles("ABC-12");
      await page.waitForTimeout(50);
    } while (Date.now() < deadline && !heading.every((part) => part.color === blue));
    assert.ok(heading.length && heading.every((part) => part.color === blue && Number(part.weight) >= 700), JSON.stringify(heading));
    const code = await styles("stateInfo");
    assert.ok(code.filter((part) => /[`{}]|stateInfo/.test(part.text)).every((part) => part.color === "rgb(206, 145, 120)"), JSON.stringify(code));
    const table = await styles("Field");
    assert.equal(new Set(table.map((part) => part.color)).size, 1, JSON.stringify(table));
    assert.equal(table[0].color, code.find((part) => part.text.startsWith("Set")).color);
    if (process.env.MARKDOWN_DIFF_SCREENSHOT) await page.screenshot({ path: process.env.MARKDOWN_DIFF_SCREENSHOT });
    console.log("Markdown diff colours passed");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().then(() => smoke(true)).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
