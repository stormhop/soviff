const { openChat } = require("./lib/workspace-smoke.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { installRenderProfile } = require("./lib/render-profile.cjs");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-audit-");
  let browser;
  try {
    const repo = path.join(preview.dir, "demo");
    const shots = process.env.REVIEW_SCREENSHOTS || path.join(preview.dir, "screens");
    await Promise.all([fs.mkdir(repo), fs.mkdir(shots, { recursive: true })]);
    const git = (...args) => execFileSync("git", ["-C", repo, ...args]);
    const main = 'package main\n\nfunc main() {\n\tprintln("hi")\n}\n';
    const updated = main.replace('"hi"', '"hello, world"');
    const readme = path.join(repo, "README.md");
    git("init", "-b", "main");
    git("config", "user.name", "Soviff Test");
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
    await post("agent/configure", {
      agent: {
        providers: [{ id: "demo", name: "Demo agent", kind: "fake", binary, scenario, model: "fake-pro" }],
      },
    });
    await post("settings/set", { patch: { checkpoints: { enabled: true }, provider: "demo", worktree: false, mode: "auto" } });
    const { composer, thread } = await openChat(page, preview.url, repo, { provider: "demo" });
    const turn = page.locator("[data-native-chat-turn-diff]");
    for (const [index, prompt] of ["Update greeting", "Add helper"].entries()) {
      await composer.fill(prompt);
      await composer.press("Enter");
      await turn.nth(index).waitFor().catch(async error => { throw Error(error.message + "\n" + await page.locator("body").ariaSnapshot()); });
    }
    await page.reload();
    await turn.nth(1).waitFor();
    const row = await turn.nth(1).boundingBox();
    assert.ok(row.y + row.height <= (await composer.boundingBox()).y + 1);
    for (const width of [1440, 1180, 1024, 940]) {
      await page.setViewportSize({ width, height: 900 });
      const bounds = await composer.boundingBox();
      assert.ok(bounds.width > 0 && bounds.x >= 0 && bounds.x + bounds.width <= width);
      await page.screenshot({ path: path.join(shots, "chat-" + width + ".png") });
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    const snapshot = await post("thread/get", { id: thread.id });
    const message = snapshot.items.filter(item => item.kind === "assistant_message").at(-1);
    const profile = await page.evaluate(({ message, id }) => window.profileDeltas(message, id), { message, id: thread.id });
    console.log("100 text deltas", profile);
    assert.equal(profile.composer, 0);
    assert.equal(profile.sidebar, 0);
    assert.equal(profile.header, 0);
    assert.equal(profile.firstMessage, 0);
    assert.ok(profile.streamed > 0 && profile.streamed <= 100);
    const summary = await turn.first().locator("..").innerText();
    assert.match(summary, /1 changed file/);
    const side = page.getByRole("complementary", { name: "Right sidebar" });
    await side.getByRole("button", { name: "Git", exact: true }).click();
    await side.getByRole("button", { name: "More source control actions" }).click();
    await page.getByRole("menuitemcheckbox", { name: "Git details" }).click();
    const refreshes = [];
    function recordRead(request) {
      const endpoint = new URL(request.url()).pathname;
      if (["/api/status", "/api/diff", "/api/git/state", "/api/history"].includes(endpoint)) refreshes.push(endpoint);
    }
    const fileRow = side.locator('[data-file="README.md"]');
    await fileRow.getByText("+2", { exact: true }).waitFor();
    page.on("request", recordRead);
    await fs.appendFile(readme, "manual edit\n");
    await fileRow.getByText("+3", { exact: true }).waitFor();
    page.off("request", recordRead);
    assert.deepEqual(refreshes.filter(endpoint => endpoint === "/api/history"), []);
    assert.equal(new Set(refreshes).size, refreshes.length, refreshes.join(", "));
    assert.equal(await turn.first().locator("..").innerText(), summary);
    let connections = 0;
    page.on("request", req => { if (new URL(req.url()).pathname === "/api/events") connections++; });
    for (let i = 0; i < 10; i++) {
      await turn.first().getByRole("button", { name: /Open diff:.*main\.go/ }).click();
      const diff = page.locator(".combined-diff:visible");
      await diff.locator(".diff-section [data-diff-path]").filter({ hasText: /^main\.go$/ }).waitFor();
      assert.equal(await diff.locator(".diff-section").count(), 1);
      assert.equal(await diff.getByRole("button", { name: "Stage file" }).count(), 0);
      await page.getByRole("tab", { name: "Smoke review" }).click();
    }
    assert.equal(connections, 0);
    await page.goto(preview.url + "/#screen=settings&sec=agents");
    const provider = page.getByRole("button", { name: "Demo agent", exact: true });
    await provider.waitFor();
    if (await provider.getAttribute("aria-expanded") !== "true") await provider.click();
    assert.equal(await page.locator('input[type="password"]:visible').count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await preview.close();
  }
}
smoke().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
