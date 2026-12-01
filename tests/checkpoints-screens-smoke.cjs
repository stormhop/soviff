const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawn } = require("node:child_process");
const { pathToFileURL } = require("node:url");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");

async function smoke() {
  const desktop = path.resolve("apps/desktop");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "hunklo-checkpoints-"));
  const repo = path.join(dir, "sample-project");
  const state = path.join(dir, "state");
  const shots = process.env.REVIEW_SCREENSHOTS || path.join(os.tmpdir(), "hunklo-screens");
  const port = 20500 + Math.floor(Math.random() * 8000);
  const url = `http://127.0.0.1:${port}`;
  let preview;
  let browser;
  try {
    await Promise.all([repo, state, shots].map((p) => fs.mkdir(p, { recursive: true })));
    const binary = (name) => {
      const file = path.join(dir, name);
      execFileSync("go", ["build", "-o", file, "./cmd/" + name], { cwd: desktop });
      return file;
    };
    const fake = binary("fakeagent");
    const previewBin = binary("preview");
    const startPreview = () => spawn(previewBin, ["-listen", "127.0.0.1:" + port, "-state", state], { cwd: desktop, stdio: "inherit" });
    preview = startPreview();
    const git = (...args) => execFileSync("git", ["-C", repo, ...args]);
    git("init", "-b", "main");
    git("config", "user.name", "Hunklo Test");
    git("config", "user.email", "test@example.invalid");
    const filename = path.join(repo, "config.txt");
    const beforeText = [
      "[features]", "enabled=false", "reviews=" + "reviewer_".repeat(90), "format=unified", "", "[runtime]",
      "workers=4", "timeout=30", "cache=local", "log=info", "retry=2", "", "[queue]",
      "max_depth=12", "strategy=fifo", "pause_on_limit=true", "", "[output]", "encoding=utf8",
      "history=local", "include_summary=false", "include_usage=true", "",
    ].join("\n");
    const afterText = beforeText.replace("enabled=false", "enabled=true").replace("include_summary=false", "include_summary=true");
    await fs.writeFile(filename, beforeText);
    git("add", "config.txt");
    git("commit", "-m", "Initial");
    await fs.writeFile(path.join(repo, "personal.txt"), "keep this edit\n");
    const scenario = path.join(dir, "review.jsonl");
    await fs.writeFile(scenario, [
      { op: "reasoning_delta", text: "Inspecting the configuration." },
      { op: "plan", explanation: "Update the default configuration", steps: [{ step: "Inspect configuration", status: "completed" }, { step: "Enable the feature", status: "in_progress" }] },
      { op: "approval", kind: "file_change", path: "config.txt", content: afterText, write: true, reason: "Enable the requested feature.", after_accept: "Updated config.txt." },
      { op: "usage", input: 4000, output_tokens: 800, context: 4800, window: 32000 },
    ].map((step) => JSON.stringify(step)).join("\n"));
    browser = await (process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium).launch({
      executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
    });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(10000);
    const prototype = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const protoURL = pathToFileURL(path.resolve("design-system/index.html")).href;
    for (const screen of ["workspace", "review", "settings"]) {
      for (const theme of ["light", "dark"]) {
        await prototype.goto(protoURL + `#os=mac&screen=${screen}&theme=${theme}`);
        await prototype.reload();
        await prototype.locator(".col").first().waitFor();
        await prototype.screenshot({ path: path.join(shots, `prototype-${screen}-${theme}.png`) });
      }
    }
    await prototype.close();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const post = async (op, data) => {
      const res = await page.request.post(url + "/api/" + op, { data });
      assert.equal(res.status(), 200, await res.text());
      return res.json();
    };
    await post("agent/configure", { agent: { providers: [{ id: "local", kind: "fake", name: "Local agent", binary: fake, scenario, model: "fake-pro" }] } });
    await post("settings/set", { patch: { provider: "local", worktree: false, mode: "ask" } });
    await page.goto(url);
    await page.getByLabel("Project folder path").fill(repo);
    await page.getByRole("button", { name: "Open", exact: true }).click();
    const composer = page.locator(".composer textarea");
    const pair = async (name) => {
      for (const theme of ["light", "dark"]) {
        await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
        await page.screenshot({ path: path.join(shots, name + "-" + theme + ".png"), animations: "disabled" });
      }
    };
    await composer.fill("Enable the feature and review the configuration. @conf");
    await page.locator(".composer").getByRole("button", { name: "config.txt" }).click();
    await page.locator(".composer .attach-chip").filter({ hasText: "config.txt" }).waitFor();
    await page.locator('.composer input[type=file]').setInputFiles({
      name: "preview.png", mimeType: "image/png",
      buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9l5v0AAAAASUVORK5CYII=", "base64"),
    });
    await page.locator(".composer .attach-chip").filter({ hasText: "preview.png" }).waitFor();
    await pair("composer");
    const sending = page.waitForRequest((req) => req.url().endsWith("/api/thread/send"));
    await composer.press("Enter");
    const input = (await sending).postDataJSON();
    assert.deepEqual(input.attachments.map((a) => a.kind), ["file", "image"]);
    assert.equal(input.attachments[0].content, beforeText);
    const approval = page.getByRole("region", { name: "Approval request" });
    await approval.waitFor();
    await page.getByRole("button", { name: "Needs approval" }).click();
    assert.equal(await approval.evaluate((el) => document.activeElement === el), true);
    await page.getByRole("button", { name: /Needs you.*1/ }).waitFor();
    await composer.fill("Queue an additional check");
    await composer.press("Enter");
    await page.getByText("Queued: Queue an additional check").waitFor();
    await page.getByRole("button", { name: "Remove from queue" }).click();
    await page.getByText("Queued: Queue an additional check").waitFor({ state: "detached" });
    await pair("sidebar-header");
    await page.getByRole("button", { name: "Needs approval" }).click();
    await page.keyboard.press("Enter");
    const summary = page.locator(".turn-summary");
    await summary.getByRole("button", {name:"Show turn changes"}).waitFor();
    await page.locator(".tool-row", {hasText:"config.txt"}).waitFor();
    assert.equal(await summary.getByText("personal.txt").count(), 0);
    const reasoning = page.locator(".fold").filter({ has: page.getByRole("button", { name: "Thinking" }) }).first();
    assert.equal(await reasoning.evaluate((el) => el.classList.contains("open")), false);
    await page.locator(".plan-steps").waitFor();
    await pair("timeline");
    await summary.getByRole("button", { name: "Show turn changes" }).click();
    const scope = page.locator(".rv-tree-head .select");
    await scope.getByText("Turn changes").waitFor();
    await page.locator("button.tnode", {hasText:"config.txt"}).waitFor();
    assert.equal(await page.locator("button.tnode").count(), 1);
    await scope.click();
    await page.locator(".pop").getByRole("button", { name: "Working tree" }).click();
    await page.locator("button.tnode", { hasText: "config.txt" }).click();
    await page.locator(".hunk-head").getByRole("button", { name: "Discard" }).first().click();
    const undo = page.getByRole("button", { name: "Undo", exact: true });
    await undo.waitFor();
    assert.equal(await fs.readFile(filename, "utf8"), afterText.replace("enabled=true", "enabled=false"));
    await undo.click();
    await page.getByText("Restored config.txt", { exact: true }).waitFor();
    assert.equal(await fs.readFile(filename, "utf8"), afterText);
    await page.getByRole("button", { name: "Back to thread" }).click();
    await page.getByRole("complementary", { name: "Session details" }).waitFor();
    await pair("session-details");
    await page.locator(".session-file", { hasText: "config.txt" }).last().click();
    await page.locator(".rv-tree-head").waitFor();
    await page.locator("button.tnode", { hasText: "config.txt" }).click();
    await page.locator(".hunk-head").first().waitFor();
    await page.getByText(/Author: Hunklo Test/).waitFor();
    await page.locator(".log-row").filter({ hasText: "Initial" }).waitFor();
    assert.doesNotMatch(await page.locator("body").innerText(), /index\.lock|Read the staged tree/);
    await pair("review");
    await page.setViewportSize({ width: 940, height: 620 });
    for (const layout of ["Split", "Unified"]) {
      await page.getByRole("button", { name: layout, exact: true }).click();
      const scroller = page.locator(".review-code-scroll");
      await page.waitForFunction(() => {
        const panel = document.querySelector(".review-code-scroll");
        if (!panel) return false;
        panel.scrollLeft = panel.scrollWidth;
        return panel.scrollLeft > 500 && document.documentElement.scrollWidth <= window.innerWidth;
      });
      await page.getByRole("button", { name: "Wrap long lines" }).click();
      await page.waitForFunction(() => {
        const panel = document.querySelector(".review-code-scroll.wrap");
        return panel && panel.scrollWidth <= panel.clientWidth + 1;
      });
      if (layout === "Unified") await pair("review-compact-wrapped");
      await page.getByRole("button", { name: "Wrap long lines" }).click();
      await scroller.evaluate((el) => { el.scrollLeft = 0; });
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.locator("button.tnode", {hasText:"config.txt"}).getByRole("checkbox", {name: "Stage file", exact: true}).click();
    await page.getByRole("checkbox", {name: "Unstage file", exact: true}).first().waitFor();
    await page.locator(".toast").filter({hasText:"Staged config.txt"}).waitFor();
    assert.match(git("diff", "--cached").toString(), /enabled=true/);
    await page.locator(".toast").filter({hasText:"Staged config.txt"}).getByRole("button",{name:"Undo",exact:true}).click();
    await page.getByRole("checkbox", {name: "Stage file", exact: true}).first().waitFor();
    await page.waitForFunction(() => !document.querySelector(".toast button"));
    assert.equal(git("diff", "--cached").length, 0);
    await page.getByRole("button", { name: "Back to thread" }).click();
    const closed = new Promise((resolve) => preview.once("exit", resolve));
    preview.kill("SIGTERM");
    await closed;
    preview = startPreview();
    await assert.doesNotReject(async () => {
      for (let attempt = 0; attempt < 100; attempt++) {
        if (await page.request.get(url).then((response) => response.ok()).catch(() => false)) return;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error("Preview did not restart");
    });
    await page.reload();
    await page.getByRole("button", {name:"Turn 1 actions"}).click();
    await page.getByRole("button",{name:"Undo turn",exact:true}).click();
    await page.getByRole("dialog",{name:"Undo turn"}).getByRole("button",{name:"Undo turn"}).click();
    await page.getByText("Restored 1 file", { exact: true }).waitFor();
    assert.equal(await fs.readFile(filename, "utf8"), beforeText);
    assert.equal(await fs.readFile(path.join(repo, "personal.txt"), "utf8"), "keep this edit\n");
    await page.locator(".session-file", { hasText: "personal.txt" }).click();
    await page.getByRole("button", { name: "Unified", exact: true }).click();
    await page.locator(".review-code-scroll .dl.a").filter({ hasText: "keep this edit" }).locator(".ln").last().click();
    await page.locator(".comment-edit textarea").fill("Keep the local note unchanged.");
    await page.locator(".comment-edit").getByRole("button", { name: /Comment/ }).click();
    const feedback = page.waitForRequest((req) => req.url().endsWith("/api/thread/send"));
    await page.locator(".feedback-bar").getByRole("button", { name: "Send to agent" }).click();
    const sent = (await feedback).postDataJSON();
    assert.equal(sent.attachments[0].kind, "review_comments");
    assert.match(sent.attachments[0].content, /Keep the local note unchanged/);
    await approval.waitFor();
    await page.getByRole("button", { name: "Needs approval" }).click();
    await page.keyboard.press("Escape");
    await page.locator(".resolved").filter({hasText: "Declined"}).waitFor();
    await page.getByRole("button", { name: /Settings/ }).click();
    await page.locator(".set-nav").waitFor();
    await page.locator(".pv-row .nm").filter({ hasText: "Local agent" }).waitFor();
    await page.getByRole("button", {name: "Show Local agent settings"}).or(page.getByRole("button",{name:"Hide Local agent settings"})).waitFor();
    await pair("settings");
    assert.deepEqual(errors, []);
    console.log("PASS: checkpoint summary, scope, discard, undo and revert. Screenshots in " + shots);
  } finally {
    if (browser) await browser.close();
    if (preview && preview.exitCode === null && !preview.signalCode) {
      const stopped = new Promise((resolve) => preview.once("exit", resolve));
      preview.kill("SIGTERM");
      await stopped;
    }
    await fs.rm(dir, { recursive: true, force: true });
  }
}
smoke().catch((error) => { console.error(error); process.exitCode = 1; });
