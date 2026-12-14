const { startTempPreview } = require("./lib/temp-preview.cjs");
const { openChat } = require("./lib/workspace-smoke.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");

async function smoke() {
  const desktop = path.resolve("apps/desktop");
  const preview = await startTempPreview("soviff-checkpoints-");
  const { dir, url } = preview;
  const repo = path.join(dir, "sample-project");
  const shots = process.env.REVIEW_SCREENSHOTS || path.join(os.tmpdir(), "soviff-screens");
  let browser;
  try {
    await Promise.all([repo, shots].map(p => fs.mkdir(p, { recursive: true })));
    const fake = path.join(dir, "fakeagent");
    execFileSync("go", ["build", "-o", fake, "./cmd/fakeagent"], { cwd: desktop });
    const git = (...args) => execFileSync("git", ["-C", repo, ...args]);
    git("init", "-b", "main");
    git("config", "user.name", "Soviff Test");
    git("config", "user.email", "test@example.invalid");
    const filename = path.join(repo, "config.txt");
    const reviewers = "reviewer_".repeat(300) + "owner";
    const beforeText = [
      "[features]", "enabled=false", "reviews=" + reviewers, "notify=team", "", "[runtime]",
      "workers=4", "timeout=30", "cache=local", "log=info", "retry=2", "", "[queue]",
      "max_depth=12", "strategy=fifo", "pause_on_limit=true", "", "[output]", "encoding=utf8",
      "history=local", "include_summary=false", "include_usage=true", "",
    ].join("\n");
    const afterText = beforeText.replace("enabled=false", "enabled=true")
      .replace("reviews=" + reviewers, "reviews=team").replace("notify=team", "notify=" + reviewers)
      .replace("include_summary=false", "include_summary=true");
    await fs.writeFile(filename, beforeText);
    git("add", "config.txt");
    git("commit", "-m", "Initial");
    await fs.writeFile(path.join(repo, "personal.txt"), "keep this edit\n");
    const scenario = path.join(dir, "review.jsonl");
    await fs.writeFile(scenario, [
      { op: "reasoning_delta", text: "Inspecting the configuration." },
      { op: "plan", explanation: "Update the default configuration", steps: [{ step: "Inspect configuration", status: "completed" }, { step: "Enable the feature", status: "in_progress" }] },
      { op: "approval", kind: "file_change", path: "config.txt", content: afterText, write: true, reason: "Enable the requested feature.", after_accept: "Updated config.txt." },
      { op: "command", command: "npm test", output: "2 tests failed", exitCode: 1 },
      { op: "usage", input: 4000, output_tokens: 800, context: 4800, window: 32000 },
    ].map((step) => JSON.stringify(step)).join("\n"));
    browser = await (process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium).launch({
      executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
    });
    const page = await browser.newPage({ locale: "en-US", viewport: { width: 1440, height: 900 } });
    if (process.env.REVIEW_BROWSER !== "webkit") await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: url });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const post = async (op, data) => {
      const res = await page.request.post(url + "/api/" + op, { data });
      assert.equal(res.status(), 200, await res.text());
      return res.json();
    };
    await post("agent/configure", { agent: { providers: [{ id: "local", kind: "fake", name: "Local agent", binary: fake, scenario, model: "fake-pro" }] } });
    await post("settings/set", { patch: { checkpoints: { enabled: true }, provider: "local", worktree: true, mode: "ask" } });
    const { composer } = await openChat(page, url, repo, { provider: "local", settings: { mode: "ask" } });
    const pair = async (name) => {
      for (const theme of ["light", "dark"]) {
        await page.evaluate((value) => { document.documentElement.classList.toggle("dark", value === "dark"); }, theme);
        await page.screenshot({ path: path.join(shots, name + "-" + theme + ".png"), animations: "disabled" });
      }
    };
    await composer.fill("Enable the feature and review the configuration. @conf");
    await page.getByRole("option", { name: "config.txt" }).click();
    await composer.locator('[data-native-chat-file-reference="config.txt"]').waitFor();
    await page.locator('input[type=file]').setInputFiles({
      name: "preview.png", mimeType: "image/png",
      buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9l5v0AAAAASUVORK5CYII=", "base64"),
    });
    await page.getByRole("button", { name: "Preview preview.png", exact: true }).waitFor();
    await page.locator('input[type=file]').setInputFiles({
      name: "demo.mp4", mimeType: "video/mp4",
      buffer: Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypmp42 sample video")]),
    });
    await composer.locator("[data-native-chat-file-reference]").filter({ hasText: "demo.mp4" }).waitFor();
    await pair("composer");
    const sending = page.waitForRequest((req) => req.url().endsWith("/api/thread/send"));
    await composer.press("Enter");
    const input = (await sending).postDataJSON();
    assert.deepEqual(input.attachments.map((a) => a.kind), ["file", "image", "file"]);
    assert.equal(input.attachments[0].content, beforeText);
    const video = input.attachments[2];
    assert.equal(video.label, "demo.mp4");
    assert.equal(video.mimeType, "video/mp4");
    assert.ok(path.isAbsolute(video.path) && video.path.includes("chat-attachments"), video.path);
    assert.equal(video.content, undefined);
    assert.equal((await fs.readFile(video.path)).toString("latin1").slice(4, 8), "ftyp");
    const approval = page.getByRole("region", { name: "Approval request" });
    await approval.waitFor();
    await pair("approval");
    await composer.fill("Queue an additional check");
    await composer.press("Enter");
    const queue = page.getByLabel("Queued messages");
    await queue.getByText("Queue an additional check").waitFor();
    await queue.getByRole("button", { name: "Remove from queue" }).click();
    await queue.waitFor({ state: "hidden" });
    await approval.getByRole("button", { name: /^Allow(?:\s|$)/ }).click();
    await page.locator("[data-native-chat-turn-diff]").getByRole("button", { name: /Open diff:.*config\.txt/ }).click();
    const diff = page.locator(".combined-diff:visible");
    await diff.locator(".monaco-diff-editor").first().waitFor();
    assert.deepEqual(await diff.locator(".diff-section [data-diff-path]").allTextContents(), ["config.txt"]);
    assert.equal(await diff.getByRole("button", { name: "Stage file" }).count(), 0);
    for (const width of [1440, 1180]) {
      await page.setViewportSize({ width, height: 800 });
      for (let layout = 0; layout < 2; layout++) {
        const toggle = diff.getByRole("button", { name: "Diff layout" });
        await toggle.click();
        await diff.locator(".modified .view-line").first().waitFor();
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await pair("turn-diff-" + width + "-" + layout);
      }
    }
    assert.equal(await fs.readFile(filename, "utf8"), afterText);
    assert.equal(await fs.readFile(path.join(repo, "personal.txt"), "utf8"), "keep this edit\n");
    await page.getByRole("tab", { name: "Smoke review" }).click();
    await page.getByRole("button", { name: /^Worked for/ }).click();
    const run = page.locator('[data-native-chat-tool-run-state="settled"]').filter({ hasText: /1 failed/ });
    await run.waitFor().catch(async error => { throw Error(error.message + "\n" + await page.locator("body").ariaSnapshot()); });
    await run.click();
    const line = page.locator("[data-native-chat-tool-run-members]").getByRole("button", { name: /npm test/ });
    await line.getByText("exit 1", { exact: true }).waitFor();
    await line.click();
    await page.getByText("2 tests failed", { exact: true }).waitFor();
    assert.deepEqual(errors, []);
    console.log("PASS: attachments, approval, queue, checkpoint scope and diff layouts. Screenshots in " + shots);
  } finally {
    if (browser) await browser.close();
    await preview.close();
  }
}
smoke().catch((error) => { console.error(error); process.exitCode = 1; });
