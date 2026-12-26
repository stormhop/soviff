const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const engines = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-chat-goal-");
  let browser;
  try {
    const repo = path.join(preview.dir, "repo");
    execFileSync("git", ["init", "-q", repo]);
    const fake = path.join(preview.dir, "fakeagent");
    execFileSync("go", ["build", "-o", fake, "./cmd/fakeagent"], { cwd: "apps/desktop" });
    const post = async (route, data) => {
      const response = await fetch(preview.url + "/api/" + route, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      const value = await response.text();
      assert.equal(response.status, 200, value);
      return JSON.parse(value);
    };
    await post("agent/configure", {
      agent: { providers: [{ id: "fake", name: "Test agent", kind: "fake", binary: fake, model: "fake-pro" }] },
    });
    const project = await post("project/add", { path: repo });
    const [ws] = await post("workspaces/list", { projectId: project.id });
    const chat = await post("chat/create", { workspaceId: ws.id, title: "Goal", provider: "fake" });

    browser = await engines[process.env.REVIEW_BROWSER || "chromium"].launch();
    const page = await browser.newPage({ locale: "en-US", viewport: { width: 1280, height: 820 } });
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(preview.url + "/#screen=workspaces&ws=" + ws.id + "&tab=chat:" + chat.id);
    const input = page.locator("[data-composer-field] [contenteditable=true], [data-composer-field][contenteditable=true]").first();
    const strip = page.locator(".goal-strip");
    const shot = async name => {
      if (!process.env.REVIEW_SCREENSHOTS) return;
      await fs.mkdir(process.env.REVIEW_SCREENSHOTS, { recursive: true });
      await page.screenshot({ path: path.join(process.env.REVIEW_SCREENSHOTS, name + ".png") });
    };

    await input.click();
    await page.keyboard.type("/g");
    await page.getByRole("option", { name: /\/goal/ }).waitFor();
    await shot("goal-command");
    await page.keyboard.press("Enter");
    await page.keyboard.type("slow release checks");
    await page.keyboard.press("Enter");
    await page.locator('.goal-strip[data-goal="working"]').waitFor();
    assert.match(await strip.innerText(), /slow release checks/);
    await shot("goal-working");

    await strip.getByRole("button", { name: "Pause goal" }).click();
    await page.locator('.goal-strip[data-goal="paused"]').waitFor();
    await shot("goal-paused");
    assert.equal((await post("thread/get", { id: chat.id })).thread.goal.status, "paused");

    await strip.getByRole("button", { name: "Resume goal" }).click();
    await page.locator('.goal-strip[data-goal="working"]').waitFor();
    await page.locator('.goal-strip[data-goal="complete"]').waitFor();
    await page.getByText("Goal step 3 of 3").waitFor();
    await shot("goal-complete");

    await strip.getByRole("button", { name: "Clear goal" }).click();
    await strip.waitFor({ state: "detached" });
    assert.equal((await post("thread/get", { id: chat.id })).thread.goal, undefined);

    await input.click();
    await page.keyboard.type("/rename Release run");
    await page.keyboard.press("Enter");
    await page.getByRole("tab", { name: /Release run/ }).first().waitFor();

    assert.deepEqual(errors, []);
    console.log("Chat goal smoke passed");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch(error => { console.error(error); process.exitCode = 1; });
