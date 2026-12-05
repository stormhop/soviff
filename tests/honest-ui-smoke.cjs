const { openChat, post } = require("./lib/workspace-smoke.cjs");
const { startTempPreview } = require("./lib/temp-preview.cjs");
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
  await fs.mkdir(repo);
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

  const preview = await startTempPreview("hunklo-honest-preview-");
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
    page.setDefaultTimeout(12000);
    const url = preview.url;
    await post(url, "agent/configure", {
      agent: {
        providers: [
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

    const { thread, workspace, composer } = await openChat(page, url, repo, { provider: "mock-api" });
    assert.equal(await page.getByRole("region", { name: "Approval request" }).count(), 0);
    await page.getByRole("button", { name: /^Permissions:/ }).click();
    await page.getByRole("menuitemradio", { name: "Ask", exact: true }).click();
    await page.getByRole("button", { name: "Permissions: Ask" }).waitFor();
    await page.getByRole("button", { name: "Model", exact: true }).click();
    await page.getByRole("option", { name: "mock-model", exact: true }).waitFor();
    assert.equal(await page.getByRole("radiogroup", { name: "Reasoning effort" }).count(), 0);
    await page.keyboard.press("Escape");
    await composer.fill("Say hello from mock");
    await composer.press("Enter");
    await page.getByText("Mock reply complete.", { exact: true }).waitFor();
    const sidebar = page.getByRole("complementary", { name: "Workspace sidebar" });
    await sidebar.getByRole("button", { name: /Smoke review/ }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Chat", exact: true }).hover();
    await page.getByRole("menuitem", { name: "Rename chat" }).click();
    await page.getByRole("textbox", { name: "Chat name" }).fill("Honest renamed thread");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await sidebar.getByRole("button", { name: /Honest renamed thread/ }).waitFor();
    await page.reload();
    await sidebar.getByRole("button", { name: /Honest renamed thread/ }).waitFor();
    assert.equal((await post(url, "thread/get", { id: thread.id })).thread.title, "Honest renamed thread");
    const side = page.getByRole("complementary", { name: "Right sidebar" });
    await side.getByRole("button", { name: "Source Control" }).click();
    await side.getByRole("button", { name: "View all", exact: true }).click();
    const section = page.locator(".diff-section:visible");
    for (const [line, note] of ["First review note", "Second review note"].entries()) {
      await section.locator(".modified .view-line").nth(line).getByText("export", { exact: true }).click();
      await page.keyboard.press("c");
      const editor = section.getByLabel("Review note");
      await editor.fill(note);
      await editor.press("Enter");
      await section.getByText(note, { exact: true }).waitFor();
    }
    const notes = await post(url, "diff/comments", { workspaceId: workspace.id, entityId: "diff:working" });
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
    await new Promise((resolve) => mock.close(resolve));
    await fs.rm(dir, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
