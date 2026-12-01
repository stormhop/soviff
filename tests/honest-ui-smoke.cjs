const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium, webkit } = require(
  process.env.PLAYWRIGHT_MODULE || "playwright",
);

(async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "hunklo-honest-ui-"));
  const repo = path.join(dir, "sample-repo");
  const shotsDir = process.env.REVIEW_SCREENSHOTS || "/private/tmp/hunklo-stage1-shots";
  await fs.mkdir(repo);
  await fs.mkdir(shotsDir, { recursive: true });
  const git = (...args) =>
    execFileSync("git", ["-C", repo, ...args], { stdio: "pipe" });
  git("init", "-b", "main");
  git("config", "user.name", "Hunklo Test");
  git("config", "user.email", "test@example.invalid");
  await fs.writeFile(
    path.join(repo, "app.ts"),
    "export const a = 1;\nexport const b = 2;\nexport const c = 3;\n",
  );
  git("add", ".");
  git("commit", "-m", "Initial");
  await fs.writeFile(
    path.join(repo, "app.ts"),
    "export const a = 10;\nexport const b = 20;\nexport const c = 3;\n",
  );

  const mock = http.createServer(async (req, res) => {
    if (req.method === "GET" && req.url === "/v1/models") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: "mock-model" }] }));
      return;
    }
    let body = "";
    for await (const chunk of req) body += chunk;
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        choices: [{ message: { role: "assistant", content: "Mock reply complete." } }],
      }),
    );
  });
  await new Promise((resolve) => mock.listen(0, "127.0.0.1", resolve));
  const mockUrl = `http://127.0.0.1:${mock.address().port}/v1`;

  const browser = await (
    process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium
  ).launch({
    headless: true,
    ...(process.env.REVIEW_BROWSER !== "webkit" && process.env.CHROMIUM_EXECUTABLE
      ? { executablePath: process.env.CHROMIUM_EXECUTABLE }
      : {}),
  });

  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const url = process.env.REVIEW_URL || "http://127.0.0.1:7421";

    const apiPost = async (op, data) => {
      const r = await page.request.post(`${url}/api/${op}`, { data });
      assert.equal(r.status(), 200, await r.text());
      return r.json();
    };

    await apiPost("agent/configure", {
      agent: {
        providers: [
          { id: "codex", name: "Codex CLI", kind: "codex", binary: "codex" },
          {
            id: "mock-api",
            name: "Local Mock",
            kind: "openai-compatible",
            baseURL: mockUrl,
            model: "mock-model",
          },
        ],
      },
    });

    await page.goto(url);
    await page.getByLabel("Project folder path").fill(repo);
    await page.getByRole("button", { name: "Open", exact: true }).click();
    await page.locator(".composer").waitFor();

    await page.locator(".p-effort").waitFor();
    await page.locator(".p-effort").click();
    await page.screenshot({path: path.join(shotsDir, "codex-reasoning.png"), animations: "disabled"});
    await page.keyboard.press("Escape");
    const speed = page.getByRole("button", {name: /^Speed:/});
    if (await speed.count()) {
      await speed.click();
      await page.screenshot({path: path.join(shotsDir, "codex-speed.png"), animations: "disabled"});
      await page.keyboard.press("Escape");
    }
    assert.equal(await page.locator(".ctx-ring").count(), 0);
    assert.equal(await page.getByText("Needs you", { exact: true }).count(), 0);
    assert.equal(await page.getByText("Needs approval", { exact: true }).count(), 0);

    await page.getByRole("button", { name: "Permissions: Default" }).click();
    await page.locator(".pop").waitFor();
    const permissions = page.locator(".pop");
    const choices = await permissions.locator(".opt .grow").evaluateAll((nodes) =>
      nodes.map((node) => node.firstChild.textContent.trim()),
    );
    assert.deepEqual(choices, ["Default", "Read-only", "Full access"]);
    await permissions.getByRole("button", { name: /^Default/, pressed: true }).waitFor();
    await page.screenshot({ path: path.join(shotsDir, "permissions-dark.png"), animations: "disabled" });
    await permissions.getByRole("button", { name: /^Read-only/ }).click();
    await page.getByRole("button", { name: "Permissions: Read-only" }).click();
    await permissions.getByRole("button", { name: /^Default/ }).click();
    await page.getByRole("button", { name: /Switch to light theme/ }).click();
    await page.getByRole("button", { name: "Permissions: Default" }).click();
    await permissions.getByRole("button", { name: /^Default/, pressed: true }).waitFor();
    await page.screenshot({ path: path.join(shotsDir, "permissions-light.png"), animations: "disabled" });
    assert.equal(
      await page.locator(".pop").getByText("Edit allow / deny rules…").count(),
      0,
    );
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /Switch to dark theme/ }).click();

    assert.equal(await page.getByRole("button", { name: "Limits", exact: true }).count(), 0);

    await page.locator(".session-file", { hasText: "app.ts" }).click();
    await page.getByRole("button", { name: "Unified", exact: true }).click();
    const addedLines = page.locator(".review-code-scroll .dl.a");
    await addedLines.first().waitFor();
    await addedLines.nth(0).locator(".ln").first().click();
    await page.locator(".comment-edit textarea").fill("First review note");
    await page.locator(".comment-edit").getByRole("button", { name: /Comment/ }).click();

    await addedLines.nth(1).locator(".ln").first().click();
    await page.locator(".comment-edit textarea").fill("Second review note");
    await page.locator(".comment-edit").getByRole("button", { name: /Comment/ }).click();

    await page.getByRole("button", { name: "Back to thread" }).click();
    await page.getByRole("button", { name: "Attach context" }).click();
    await page.locator(".pop").waitFor();
    assert.equal(await page.locator(".pop").getByText("File or folder…").count(), 0);
    const reviewCommentsOpt = page.locator(".pop .opt").filter({ hasText: "Review comments" });
    assert.equal((await reviewCommentsOpt.locator(".right").innerText()).trim(), "2");
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: "Model" }).click();
    await page.locator(".pop").getByRole("button", { name: "mock-model" }).click();
    await page.locator(".composer textarea").fill("Say hello from mock");
    await page.locator(".composer textarea").press("Enter");
    await page.getByText("Mock reply complete.", { exact: true }).waitFor();

    await page.locator(".crumb.title").click();
    const titleInput = page.getByLabel("Thread title");
    await titleInput.fill("Honest renamed thread");
    const renameResp = page.waitForResponse((r) => r.url().endsWith("/api/thread/rename"));
    await titleInput.press("Enter");
    const renamed = await (await renameResp).json();
    assert.equal(renamed.title, "Honest renamed thread");
    await page.locator(".crumb.title").getByText("Honest renamed thread").waitFor();
    await page.locator(".thread .t-title").getByText("Honest renamed thread").waitFor();

    await page.screenshot({ path: path.join(shotsDir, "workspace-dark.png") });
    await page.reload();
    await page.locator(".crumb.title").getByText("Honest renamed thread").waitFor();

    await page.getByRole("button", { name: /Switch to light theme/ }).click();
    await page.screenshot({ path: path.join(shotsDir, "workspace-light.png") });
    await page.getByRole("button", { name: /Switch to dark theme/ }).click();

    await page.getByRole("button", { name: /Review changes/ }).click();
    await page.locator(".rv-tree-head").waitFor();
    await page.screenshot({ path: path.join(shotsDir, "review-dark.png") });
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: /Settings/ }).click();
    await page.locator(".set-nav").waitFor();
    assert.equal(await page.locator(".set-nav").getByText("Instructions & MCP").count(), 1);

    await page.locator(".set-nav").getByRole("button", { name: "Harness defaults" }).click();
    assert.equal(await page.getByLabel("Default reasoning effort").count(), 0);
    assert.equal(await page.locator(".set-body").getByText("Ask", { exact: true }).count(), 1);
    assert.equal(await page.locator(".set-body").getByText("Budget per run").count(), 0);
    assert.equal(await page.locator(".set-body").getByText("Context & recovery").count(), 0);
    await page.screenshot({ path: path.join(shotsDir, "settings-harness-dark.png") });

    await page.locator(".set-nav").getByRole("button", { name: "Permissions" }).click();
    assert.equal(await page.locator(".set-body").getByText("Ask", { exact: true }).count(), 1);
    assert.equal(await page.locator(".set-body").getByText("Rules", { exact: true }).count(), 1);

    await page.locator(".set-nav").getByRole("button", { name: "Notifications" }).click();
    await page.getByRole("switch", { name: "Approval notifications" }).waitFor();

    await page.locator(".set-nav").getByRole("button", { name: "Appearance" }).click();
    assert.equal(await page.locator(".set-body").getByText("Window frame").count(), 0);
    await page.locator(".set-body").getByRole("button", { name: "Light", exact: true }).click();
    await page.screenshot({ path: path.join(shotsDir, "settings-appearance-light.png") });

    assert.equal(await page.locator("[title]").count(), 0);
    assert.deepEqual(errors, []);
    console.log("PASS: honest UI verified — hidden controls absent, real comment count, persisted rename, zero tooltips/errors.");
  } finally {
    await browser.close();
    await new Promise((resolve) => mock.close(resolve));
    await fs.rm(dir, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
