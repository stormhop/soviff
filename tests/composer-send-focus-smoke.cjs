const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const playwright = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { openWorkspaceChat, post } = require("./lib/workspace-smoke.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-composer-focus-");
  const { dir, url } = preview;
  const repo = path.join(dir, "focus-fixture");
  const binary = path.join(dir, "fakeagent");
  const scenario = path.join(dir, "scenario.jsonl");
  let browser;
  try {
    await fs.mkdir(repo);
    execFileSync("git", ["init", "-qb", "main", repo]);
    execFileSync("go", ["build", "-o", binary, "./cmd/fakeagent"], { cwd: "apps/desktop" });
    await fs.writeFile(scenario, JSON.stringify({ op: "text_delta", text: "Done" }) + "\n");
    await post(url, "agent/configure", {
      agent: { providers: [{ id: "fake", kind: "fake", name: "Test", binary, scenario, model: "fake-pro" }] },
    });
    await post(url, "settings/set", { patch: { uiLanguage: "en", generatedChatTitles: false, onboarding: { done: true } } });
    const project = await post(url, "project/add", { path: repo });
    const [workspace] = await post(url, "workspaces/list", { projectId: project.id });
    for (const engine of ["webkit", "chromium"]) {
      browser = await playwright[engine].launch();
      const page = await browser.newPage({ viewport: { width: 1100, height: 800 }, reducedMotion: "reduce" });
      page.setDefaultTimeout(10000);
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      const { composer } = await openWorkspaceChat(page, url, workspace, { provider: "fake", title: "Focus " + engine });
      let release;
      await page.route("**/api/thread/send", async (route) => {
        await new Promise((resolve) => { release = resolve; });
        await route.continue();
      });
      await composer.click();
      const focusShadow = await composer.evaluate((node) =>
        getComputedStyle(node.closest(".native-chat-composer-stack")).boxShadow,
      );
      assert.match(focusShadow, /0px 0px 0px 1px(?:,|$)/, engine + ": the message box has a thin focus ring");
      const waitForInput = async (ready) => {
        for (let attempt = 0; attempt < 500; attempt++) {
          if (await composer.evaluate(ready)) return;
          await page.waitForTimeout(10);
        }
        assert.fail(engine + ": the message field did not change state after sending");
      };
      for (const [round, lines] of [["First"], ["Second", "with another line"]].entries()) {
        await page.keyboard.type(lines[0]);
        for (const line of lines.slice(1)) {
          await page.keyboard.press("Shift+Enter");
          await page.keyboard.type(line);
        }
        await page.keyboard.press("Enter");
        await waitForInput((node) => node.contentEditable === "false");
        while (!release) await page.waitForTimeout(10);
        release();
        release = undefined;
        await waitForInput((node) => node.contentEditable === "true" && node.textContent === "" && document.activeElement === node);
        await page.keyboard.type("Next");
        assert.deepEqual(
          await composer.evaluate((node) => [...node.children].map((line) => line.textContent)),
          ["Next"],
          `${engine}, message ${round + 1}: text typed after sending must stay on the first line`,
        );
        await page.getByText("Done", { exact: true }).nth(round).waitFor();
        await page.getByRole("button", { name: "Stop", exact: true }).waitFor({ state: "detached" });
        await page.keyboard.press("ControlOrMeta+A");
        await page.keyboard.press("Backspace");
      }
      assert.deepEqual(errors, []);
      await browser.close();
      browser = undefined;
    }
    console.log("Composer: focus and caret after sending passed");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
