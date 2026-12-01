const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { installRenderProfile } = require("./lib/render-profile.cjs");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke() {
  const preview = await startTempPreview("hunklo-audit-");
  let browser;
  try {
    const repo = path.join(preview.dir, "demo");
    const shots = path.resolve("reports/stage-9", process.env.AUDIT_BASELINE ? "before" : "after");
    await Promise.all([fs.mkdir(repo), fs.mkdir(shots, { recursive: true })]);
    const git = (...args) => execFileSync("git", ["-C", repo, ...args]);
    const main = 'package main\n\nfunc main() {\n\tprintln("hi")\n}\n';
    const updated = main.replace('"hi"', '"hello, world"');
    const readme = path.join(repo, "README.md");
    git("init", "-b", "main");
    git("config", "user.name", "Hunklo Test");
    git("config", "user.email", "test@example.invalid");
    await fs.writeFile(path.join(repo, "main.go"), main);
    await fs.writeFile(readme, "# Demo\n");
    git("add", ".");
    git("commit", "-m", "Initial");
    await fs.appendFile(readme, "x\n");
    const binary = path.join(preview.dir, "fakeagent");
    execFileSync("go", ["build", "-o", binary, "./cmd/fakeagent"], { cwd: "apps/desktop" });
    const scenario = path.join(preview.dir, "audit.jsonl");
    await fs.writeFile(
      scenario,
      [
        { op: "text_delta", text: "I will update the greeting." },
        { op: "file_change", path: "main.go", write: true, content: updated },
        { op: "usage", input: 12000, output_tokens: 3000, cached: 1000, context: 15000, window: 200000 },
        { op: "turn_separator" },
        { op: "text_delta", text: "Adding a helper file and README notes." },
        {
          op: "file_change",
          path: "util.go",
          kind: "add",
          write: true,
          content: "package main\n\nfunc add(a, b int) int { return a + b }\n",
        },
        { op: "file_change", path: "README.md", write: true, content: "# Demo\n\nNow with util.\n" },
      ]
        .map((step) => JSON.stringify(step))
        .join("\n"),
    );
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.addInitScript(installRenderProfile);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(5000);
    const post = async (op, data) => {
      const res = await page.request.post(preview.url + "/api/" + op, { data });
      assert.equal(res.status(), 200, await res.text());
      return res.json();
    };
    const failures = [];
    async function check(name, run) {
      try {
        await run();
      } catch (e) {
        failures.push(name + ": " + e.message);
      }
    }
    const pair = async (name) => {
      for (const theme of ["light", "dark"]) {
        await page.evaluate((t) => {
          document.documentElement.dataset.theme = t;
        }, theme);
        await page.screenshot({
          path: path.join(shots, name + "-" + theme + ".png"),
          animations: "disabled",
        });
      }
    };
    await post("agent/configure", {
      agent: {
        providers: [{ id: "demo", name: "Demo agent", kind: "fake", binary, scenario, model: "fake-pro" }],
      },
    });
    await post("settings/set", { patch: { provider: "demo", worktree: false, mode: "auto" } });
    await page.goto(preview.url);
    await page.getByLabel("Project folder path").fill(repo);
    await page.getByRole("button", { name: "Open", exact: true }).click();
    const composer = page.locator(".composer textarea");
    const turn = page.getByRole("button", { name: "Show turn changes" });
    for (const [i, prompt] of ["Update greeting", "Add helper"].entries()) {
      await composer.fill(prompt);
      await composer.press("Enter");
      await turn.nth(i).waitFor();
    }
    await page.reload();
    await turn.nth(1).waitFor();
    await check("last turn visible above composer", async () => {
      const row = await turn.nth(1).boundingBox();
      const dock = await page.locator(".composer-dock").boundingBox();
      assert.ok(row.y + row.height <= dock.y + 1);
    });
    const panel = page.getByRole("complementary", { name: "Session details" });
    if (!(await panel.isVisible())) await page.getByRole("button", { name: "Toggle session panel" }).click();
    for (const width of [1440, 1180, 1024, 940]) {
      await page.setViewportSize({ width, height: 900 });
      await pair("thread-" + width);
      const toggle = page.getByRole("button", { name: "Toggle session panel" });
      await toggle.click();
      await pair("thread-editor-" + width);
      assert.ok(await page.locator(".composer [aria-label=Model] .lbl").isVisible());
      await toggle.click();
      await check("center width " + width, async () => assert.ok((await composer.boundingBox()).width > 370));
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    const threadId = decodeURIComponent(new URL(page.url()).hash.split("/").at(-1));
    const thread = await post("thread/get", { id: threadId });
    const message = thread.items.filter((it) => it.kind === "assistant_message").at(-1);
    const profile = await page.evaluate(({ message, threadId }) => window.profileDeltas(message, threadId), {
      message,
      threadId,
    });
    console.log("100 text deltas", profile);
    assert.deepEqual(profile, {
      composer: 0,
      sidebar: 0,
      header: 0,
      timeline: 0,
      firstMessage: 0,
      streamed: 100,
    });
    const originalStats = await page
      .locator(".turn-summary .diff-stat,.fold-head .diff-stat")
      .allTextContents();
    assert.deepEqual(
      originalStats.map((s) => s.trim()),
      ["+1 −1", "+1 −1", "+5 −1", "+5 −1"],
    );
    const header = page.getByRole("button", { name: "Review thread changes" });
    assert.equal((await header.textContent()).trim(), "+6 −2");
    assert.equal((await page.locator(".thread.on .diff-stat").textContent()).trim(), "+6 −2");
    const apiReads = [];
    const record = (req) => {
      const name = new URL(req.url()).pathname;
      if (["/api/status", "/api/diff", "/api/git/state", "/api/history"].includes(name)) apiReads.push(name);
    };
    page.on("request", record);
    const readmeAfter = await fs.readFile(readme, "utf8");
    await fs.appendFile(readme, "manual edit\n");
    await page.waitForFunction(
      () =>
        document.querySelector(".session-file:last-of-type") &&
        [...document.querySelectorAll(".session-file")].some(
          (el) => el.textContent.includes("README.md") && el.textContent.includes("+3"),
        ),
    );
    await page.waitForTimeout(300);
    page.off("request", record);
    assert.ok(apiReads.length <= 2, apiReads.join(", "));
    assert.deepEqual(
      await page.locator(".turn-summary .diff-stat,.fold-head .diff-stat").allTextContents(),
      originalStats,
    );
    assert.equal((await header.textContent()).trim(), "+6 −2");
    assert.equal((await page.locator(".thread.on .diff-stat").textContent()).trim(), "+6 −2");
    await fs.writeFile(readme, readmeAfter);
    console.log("Manual save", apiReads);
    let connections = 0;
    page.on("request", (req) => {
      if (new URL(req.url()).pathname === "/api/events") connections++;
    });
    for (let i = 0; i < 10; i++) {
      await turn.first().click();
      await page.locator(".rv-tree-head").waitFor();
      await page.locator(".hunk-head").first().waitFor();
      await check("turn route " + i, async () => {
        assert.match(page.url(), /[?&]mode=turn/);
        assert.equal(await page.locator("button.tnode").count(), 1);
        assert.match(await page.locator("button.tnode").innerText(), /main.go/);
      });
      if (!i) {
        for (const layout of ["Split", "Unified"]) {
          await page.getByRole("button", { name: layout, exact: true }).click();
          await pair("review-" + layout);
          await check("deleted line in " + layout, async () => {
            const row = page
              .locator(layout === "Split" ? ".side.d" : ".dl.d")
              .filter({ hasText: 'println("hi")' });
            assert.equal(await row.count(), 1);
            assert.equal(await row.locator(".sg").innerText(), "−");
          });
        }
        await check("history actions", async () =>
          assert.equal(await page.getByRole("button", { name: /^(Stage|Commit)( |$)/ }).count(), 0),
        );
      }
      await page.getByRole("button", { name: "Back to thread" }).click();
    }
    await check("SSE navigation", async () => assert.equal(connections, 0));
    await page
      .getByRole("button", { name: /Settings/ })
      .first()
      .click();
    await page.locator(".set-nav").waitFor();
    await page
      .locator(".set-group")
      .filter({ has: page.getByRole("heading", { name: "Coding agents" }) })
      .locator(".pv-row")
      .filter({ hasText: "Demo agent" })
      .waitFor();
    await page.getByRole("button", { name: "Hide Demo agent settings" }).waitFor();
    assert.equal(await page.locator(".pv-detail input[type=password]").count(), 0);
    await pair("settings");
    await page.goBack();
    await turn.nth(1).waitFor();
    const observer = await browser.newPage();
    await observer.goto(page.url());
    await observer.getByRole("button", { name: "Turn 2 actions" }).waitFor();
    await page.getByRole("button", { name: "Turn 1 actions" }).click();
    await page.getByRole("button", { name: "Undo turn", exact: true }).click();
    const confirmAll = page.getByRole("dialog", { name: "Undo turn" });
    await confirmAll.getByRole("heading", { name: "Undo turns 1, 2?" }).waitFor();
    for (const file of ["main.go", "util.go", "README.md"])
      await confirmAll.getByText(file, { exact: true }).waitFor();
    await page.keyboard.press("Escape");
    await confirmAll.waitFor({ state: "hidden" });
    assert.equal(await turn.count(), 2);
    await check("undo turns in reverse order", async () => {
      for (const index of [2, 1]) {
        await page.getByRole("button", { name: "Turn " + index + " actions" }).click();
        await page.getByRole("button", { name: "Undo turn", exact: true }).click();
        const dialog = page.getByRole("dialog");
        await dialog.waitFor();
        assert.match(await dialog.innerText(), index === 2 ? /README.md/ : /main.go/);
        await page.keyboard.press("Enter");
        await page
          .getByText("Restored " + index + (index === 1 ? " file" : " files"), { exact: true })
          .waitFor();
        assert.equal(await fs.readFile(readme, "utf8"), "# Demo\nx\n");
        assert.equal(await fs.readFile(path.join(repo, "main.go"), "utf8"), index === 2 ? updated : main);
        await assert.rejects(fs.stat(path.join(repo, "util.go")), { code: "ENOENT" });
        assert.equal(await page.getByText("Reverted", { exact: true }).count(), 3 - index);
        await observer
          .getByText("Reverted", { exact: true })
          .nth(2 - index)
          .waitFor();
      }
    });
    assert.deepEqual(errors, []);
    assert.deepEqual(failures, []);
  } finally {
    if (browser) await browser.close();
    await preview.close();
  }
}
smoke().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
