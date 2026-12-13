const { openChat, post } = require("./lib/workspace-smoke.cjs");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium, webkit } = require(
  process.env.PLAYWRIGHT_MODULE || "playwright",
);

(async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "soviff-honest-ui-"));
  const repo = path.join(dir, "sample-repo");
  await fs.mkdir(repo);
  const git = (...args) =>
    execFileSync("git", ["-C", repo, ...args], { stdio: "pipe" });
  git("init", "-b", "main");
  git("config", "user.name", "Soviff Test");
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

  const fake = path.join(dir, "fakeagent");
  const scenario = path.join(dir, "scenario.jsonl");
  execFileSync("go", ["build", "-o", fake, "./cmd/fakeagent"], { cwd: "apps/desktop" });
  await fs.writeFile(scenario, JSON.stringify({ op: "text_delta", text: "Mock reply complete." }) + "\n");
  const preview = await startTempPreview("soviff-honest-preview-", { ...process.env, HOME: dir });
  const browser = await (
    process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium
  ).launch({
    headless: true,
    ...(process.env.REVIEW_BROWSER !== "webkit" && process.env.CHROMIUM_EXECUTABLE
      ? { executablePath: process.env.CHROMIUM_EXECUTABLE }
      : {}),
  });

  try {
    const page = await browser.newPage({ locale: "en-US", viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(12000);
    const url = preview.url;
    await post(url, "agent/configure", {
      agent: {
        providers: [
          {
            id: "mock-api",
            name: "Local Mock",
            kind: "fake",
            binary: fake,
            scenario,
            model: "mock-model",
          },
        ],
      },
    });

    await page.route("**/api/agent/models", (route) => route.fulfill({
      json: {
        ok: true,
        models: ["mock-model"],
        defaultModel: "mock-model",
        modelOptions: { "mock-model": { displayName: "mock-model", supportedReasoningEfforts: [] } },
      },
    }));
    const { thread, workspace, composer } = await openChat(page, url, repo, { provider: "mock-api" });
    assert.equal(await page.getByRole("region", { name: "Approval request" }).count(), 0);
    await page.getByRole("button", { name: /^Permissions:/ }).click();
    await page.getByRole("menuitemradio", { name: "Ask for approval", exact: true }).click();
    await page.getByRole("button", { name: "Permissions: Ask for approval" }).waitFor();
    await page.getByRole("button", { name: "Model", exact: true }).click();
    await page.getByRole("option", { name: "mock-model", exact: true }).waitFor();
    assert.equal(await page.getByRole("radiogroup", { name: "Reasoning effort" }).count(), 0);
    await page.keyboard.press("Escape");
    await composer.fill("Say hello from mock");
    await composer.press("Enter");
    await page.getByText("Mock reply complete.", { exact: true }).waitFor();
    const sidebar = page.getByRole("complementary", { name: "Workspace sidebar" });
    await sidebar.locator("[data-sidebar-chat]", { hasText: "Smoke review" }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Chat", exact: true }).hover();
    await page.getByRole("menuitem", { name: "Rename chat" }).click();
    await page.getByRole("textbox", { name: "Chat name" }).fill("Honest renamed thread");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    const renamed = sidebar.locator("[data-sidebar-chat]", { hasText: "Honest renamed thread" });
    await renamed.waitFor();
    await page.reload();
    await renamed.waitFor();
    assert.equal((await post(url, "thread/get", { id: thread.id })).thread.title, "Honest renamed thread");
    const side = page.getByRole("complementary", { name: "Right sidebar" });
    await side.getByRole("button", { name: "Git", exact: true }).click();
    await side.getByRole("button", { name: "View all", exact: true }).click();
    const section = page.locator(".diff-section:visible");
    await section.locator(".modified .line-insert").first().waitFor();
    for (const [line, note] of ["First review note", "Second review note"].entries()) {
      const changed = section.locator(".modified .view-line").filter({ hasText: line ? "export const b = 20;" : "export const a = 10;" }).last();
      await changed.waitFor();
      await changed.hover({ position: { x: 10, y: 7 } });
      const bounds = await changed.boundingBox();
      const gutter = await section.locator(".modified .glyph-margin").last().boundingBox();
      await page.mouse.click(gutter.x + gutter.width / 2, bounds.y + bounds.height / 2);
      const editor = section.getByLabel("Review note");
      await editor.fill(note);
      const saved = page.waitForResponse(response => response.url().endsWith("/api/diff/comment") && response.ok());
      await editor.press("Enter");
      await saved;
      await section.getByText(note, { exact: true }).waitFor();
    }
    const notes = await post(url, "diff/comments", { workspaceId: workspace.id, entityId: "diff:unstaged" });
    assert.deepEqual(notes.map(note => note.body).sort(), ["First review note", "Second review note"]);
    await page.getByLabel("Send notes to").click();
    await page.getByRole("menuitem", { name: "Honest renamed thread", exact: true }).click();
    await page.getByText("Address the review comments.", { exact: true }).waitFor();
    const snapshot = await post(url, "thread/get", { id: thread.id });
    const attachment = snapshot.items.flatMap(item => item.payload?.attachments || []).find(item => item.kind === "review_comments");
    assert.ok(attachment, "The chat request must contain the review notes");
    assert.match(attachment.content, /First review note/);
    assert.match(attachment.content, /Second review note/);
    await page.goto(url + "/#screen=settings&sec=agents");
    await page.getByRole("button", { name: "Local Mock", exact: true }).waitFor();
    assert.equal(await page.getByText("Budget per run", { exact: true }).count(), 0);
    assert.equal(await page.locator("button[title]").count(), 0);
    assert.deepEqual(errors, []);
    console.log("PASS: honest UI verified — hidden controls absent, real comment count, persisted rename, zero tooltips/errors.");
  } finally {
    await browser.close();
    await preview.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
