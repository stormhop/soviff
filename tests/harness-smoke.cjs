const { chromium, webkit } = require(
  process.env.PLAYWRIGHT_MODULE || "playwright",
);
const fs = require("node:fs/promises");
const { execFileSync } = require("node:child_process");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

(async () => {
  const fixture = await fs.mkdtemp(
    path.join(os.tmpdir(), "hunklo-harness-smoke-"),
  );
  const taskWorktrees = new Set();
  const git = (...args) =>
    execFileSync("git", ["-C", fixture, ...args], { stdio: "pipe" });
  git("init", "-b", "main");
  git("config", "user.name", "Review Tests");
  git("config", "user.email", "test@example.invalid");
  await fs.writeFile(
    path.join(fixture, "hello.go"),
    "package hello\n\nvar Value = 1\n",
  );
  await fs.writeFile(path.join(fixture, "dirty.txt"), "Committed version\n");
  git("add", ".");
  git("commit", "-m", "Initial fixture");
  await fs.writeFile(path.join(fixture, "staged.txt"), "Keep staged work\n");
  git("add", "staged.txt");
  await fs.writeFile(path.join(fixture, "dirty.txt"), "Unstaged source edit\n");
  await fs.writeFile(path.join(fixture, "untracked.txt"), "Untracked source file\n");
  const expectedOriginalStatus = git("status", "--porcelain").toString();
  let calls = 0;
  const errors = [];
  const mock = http.createServer(async (req, res) => {
    try {
      if (req.method === "GET" && req.url === "/v1/models") {
        res.setHeader("Content-Type", "application/json");
        if (req.headers.authorization !== "Bearer harness-test-key") {
          res.writeHead(401);
          res.end(JSON.stringify({ error: { message: "Invalid test key" } }));
        } else {
          res.end(
            JSON.stringify({
              data: [{ id: "test-model" }, { id: "second-model" }],
            }),
          );
        }
        return;
      }
      let text = "";
      for await (const chunk of req) text += chunk;
      const body = JSON.parse(text);
      if (req.headers.authorization !== "Bearer harness-test-key")
        throw Error("API key not forwarded");
      calls++;
      if (req.url !== "/v1/responses") throw Error("Wrong Responses endpoint");
      const last = body.input.at(-1);
      res.setHeader("Content-Type", "application/json");
      const finish = (text) =>
        res.end(
          JSON.stringify({
            status: "completed",
            output: [
              {
                type: "message",
                role: "assistant",
                content: [{ type: "output_text", text }],
              },
            ],
          }),
        );
      if (last.role === "user" && last.content === "Wait until I stop you") {
        const timer = setTimeout(() => finish("Unexpected finish"), 20000);
        res.on("close", () => clearTimeout(timer));
        return;
      }
      if (calls === 1) {
        await new Promise((resolve) => setTimeout(resolve, 800));
        res.end(
          JSON.stringify({
            status: "completed",
            output: [
              {
                type: "message",
                role: "assistant",
                content: [
                  { type: "output_text", text: "I will update hello.go." },
                ],
              },
              {
                type: "function_call",
                id: "fc-1",
                call_id: "edit-1",
                name: "edit_file",
                arguments: JSON.stringify({
                  path: "hello.go",
                  old_text: "Value = 1",
                  new_text: "Value = 42",
                }),
              },
            ],
          }),
        );
      } else {
        if (calls === 2 && !last.output.includes("Updated hello.go"))
          throw Error("Tool output missing");
        if (calls === 3 && body.input.length < 5)
          throw Error("Conversation lost on follow-up");
        if (calls === 3) {
          if (
            !last.content.includes("Current review context") ||
            !last.content.includes("hello.go")
          )
            throw Error("Current diff was not included in the sent task");
          if (Buffer.byteLength(last.content, "utf8") > 64000)
            throw Error("Attached diff exceeded its size limit");
          finish("Current diff attachment received.");
        } else if (calls === 4) {
          if (!last.content.includes("Please explain why 42"))
            throw Error("Review feedback missing from continuation");
          finish("Review feedback received in this conversation.");
        } else {
          finish("Updated hello.go to use 42. Tests were not run.");
        }
      }
    } catch (e) {
      errors.push(e.message);
      res.writeHead(500);
      res.end("mock failed");
    }
  });
  await new Promise((resolve) => mock.listen(0, "127.0.0.1", resolve));
  const browser = await (
    process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium
  ).launch({ headless: true });
  try {
    const page = await browser.newPage({
      viewport: { width: 1512, height: 982 },
    });
    page.on("pageerror", (e) => errors.push(e.message));
    const base = process.env.REVIEW_URL || "http://127.0.0.1:7421";
    await page.goto(base);
    await page.locator(".branch, .modal").first().waitFor();
    if (!(await page.getByRole("dialog").count()))
      await page.locator(".repo-picker").click();
    await page.getByLabel("Repository path", { exact: true }).fill(fixture);
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Open repository", exact: true })
      .click();
    await page
      .getByRole("navigation", { name: "Workspace tabs" })
      .getByRole("button", { name: "Providers", exact: true })
      .click();
    await page
      .locator(".provider-entry")
      .filter({ hasText: "OpenAI API" })
      .click();
    await page
      .getByLabel("API base URL")
      .fill(`http://127.0.0.1:${mock.address().port}/v1`);
    await page.getByLabel("API key", { exact: true }).fill("invalid-test-key");
    const check = () =>
      Promise.all([
        page
          .waitForResponse((r) => r.url().endsWith("/api/agent/check-provider"))
          .then((r) => r.json()),
        page
          .getByRole("button", { name: "Test connection", exact: true })
          .click(),
      ]).then(([result]) => result);
    if ((await check()).ok !== false)
      throw Error("Invalid API key passed the connection check");
    await page.getByLabel("API key", { exact: true }).fill("harness-test-key");
    const probe = await check();
    if (!probe.ok || !probe.models.includes("test-model"))
      throw Error("Missing model discovery result: " + JSON.stringify(probe));
    await page.getByRole("button", { name: "Choose provider model", exact: true }).click();
    await page.getByRole("option", { name: "test-model", exact: true }).click();
    await page
      .getByRole("button", { name: "Save changes", exact: true })
      .click();
    await page.screenshot({ path: "/private/tmp/hunklo-harness-providers.png" });
    await page
      .getByRole("button", { name: "Use in agent", exact: true })
      .click();
    if (
      (
        await page
          .getByRole("button", { name: "Choose provider", exact: true })
          .innerText()
      ).trim() !== "OpenAI API"
    )
      throw Error("Saved provider was not selected in the new task");
    const composerModel = page.getByRole("button", {
      name: "Choose model",
      exact: true,
    });
    await composerModel.click();
    await page
      .getByRole("option", { name: "second-model", exact: true })
      .click();
    if ((await composerModel.innerText()).trim() !== "second-model")
      throw Error("Could not select a discovered model in the composer");
    await page.screenshot({ path: "/private/tmp/hunklo-harness-empty.png" });
    await page
      .getByRole("button", { name: /Review working changes/ })
      .click();
    if (await page.getByLabel("Task isolation").isChecked())
      throw Error("Review working changes kept the isolated-task setting");
    await page.reload();
    await page.getByLabel("Agent task").waitFor();
    if (
      await page.getByLabel("Task isolation").isChecked() ||
      !(await page.getByLabel("Agent task").inputValue()).startsWith(
        "Review working changes",
      )
    )
      throw Error("New-task isolation choice did not survive reload");
    await page.getByLabel("Task isolation").check();
    await page.getByLabel("Agent task").fill("Change the value to 42");
    const firstStart = page.waitForResponse((r) =>
      r.url().endsWith("/api/agent/start"),
    );
    await page.getByRole("button", { name: "Send task", exact: true }).click();
    const firstSession = await (await firstStart).json();
    if (!firstSession.worktreePath || !firstSession.baseCommit)
      throw Error("Isolated task did not expose its worktree and base commit");
    taskWorktrees.add(firstSession.worktreePath);
    await page
      .getByText("Updated hello.go to use 42. Tests were not run.", {
        exact: true,
      })
      .waitFor();
    await page.locator(".agent-status.completed").waitFor();
    if (
      !(await fs.readFile(path.join(fixture, "hello.go"), "utf8")).includes(
        "Value = 1",
      )
    )
      throw Error("The isolated task modified the source checkout");
    if (
      git("-C", firstSession.worktreePath, "status", "--porcelain")
        .toString()
        .includes("staged.txt") ||
      !(await fs
        .readFile(path.join(firstSession.worktreePath, "hello.go"), "utf8"))
        .includes("Value = 42"))
      throw Error("The task worktree did not contain only the agent's work");
    if (git("status", "--porcelain").toString() !== expectedOriginalStatus)
      throw Error("The source checkout's staged or unstaged changes were changed");
    await page.screenshot({ path: "/private/tmp/hunklo-harness-agent.png" });
    await page
      .getByLabel("Agent task")
      .fill("Draft for the existing conversation");
    await page
      .getByRole("button", { name: "New agent session", exact: true })
      .click();
    await page.getByLabel("Agent task").fill("Draft for a new conversation");
    await page.reload();
    await page.getByLabel("Agent task").waitFor();
    await page.waitForFunction(
      (name) =>
        document.querySelector(".repo-picker strong")?.textContent === name,
      path.basename(fixture),
    );
    await page.waitForFunction(
      () =>
        document.querySelector('[aria-label="Agent task"]')?.value ===
        "Draft for a new conversation",
    );
    const reloadedDraft = await page.getByLabel("Agent task").inputValue();
    if (reloadedDraft !== "Draft for a new conversation")
      throw Error("New conversation draft did not survive reload");
    await page
      .getByLabel("Search conversations")
      .fill("no matching conversation");
    await page.getByText("No conversations match").waitFor();
    await page.getByLabel("Search conversations").fill("Change the value");
    await page
      .locator(".session-item")
      .filter({ hasText: "Change the value" })
      .click();
    if (
      (await page.getByLabel("Agent task").inputValue()) !==
      "Draft for the existing conversation"
    )
      throw Error("Existing conversation draft was not restored");
    await page
      .getByRole("button", { name: "New agent session", exact: true })
      .click();
    if (
      (await page.getByLabel("Agent task").inputValue()) !==
      "Draft for a new conversation"
    )
      throw Error("New conversation draft was lost while switching sessions");
    await page.getByLabel("Agent task").fill("");
    await page.getByLabel("Search conversations").fill("");
    await page
      .locator(".session-item")
      .filter({ hasText: "Change the value" })
      .click();
    const toolActivity = page.locator(".agent-tool").first();
    await toolActivity.locator("summary").click();
    await page
      .getByRole("button", { name: "View diff for hello.go", exact: true })
      .click();
    await page.locator(".diff-table").waitFor();
    await page.getByText(`Task changes from ${firstSession.baseCommit.slice(0, 7)}`).waitFor();
    await page
      .getByRole("button", { name: "Back to repository", exact: true })
      .click();
    const stagedFile = page.getByRole("button", { name: /staged\.txt/ });
    await stagedFile.waitFor();
    await stagedFile.click();
    await page.locator(".diff-table").waitFor();
    if ((await page.locator(".diff-table").innerText()).includes("Value = 42"))
      throw Error("Task changes replaced the source checkout diff");
    await page
      .getByRole("navigation", { name: "Workspace tabs" })
      .getByRole("button", { name: "Agent", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Review changes", exact: true })
      .click();
    await page.locator(".diff-table").waitFor();
    await page.waitForFunction(
      () => document.querySelector(".diff-table")?.textContent?.includes("Value = 42"),
    );
    if (!(await page.locator(".diff-table").innerText()).includes("42"))
      throw Error("Agent edit missing from Changes tab");
    await page.keyboard.press("Meta+r");
    await page.waitForFunction(
      () =>
        document.querySelector(".task-comparison-label") &&
        document.querySelector(".diff-table")?.textContent?.includes("Value = 42"),
    );
    if (
      (await page.locator(".repo-picker strong").innerText()).trim() !==
      path.basename(fixture)
    )
      throw Error("Refreshing task changes replaced the source repository context");
    await fs.appendFile(
      path.join(firstSession.worktreePath, "hello.go"),
      `\nvar Long = "${"x".repeat(30000)}"\n`,
    );
    await page.locator(".refresh-button").click();
    await page.getByRole("button", { name: "Ask agent", exact: true }).click();
    if (
      (await page.getByLabel("Agent task").inputValue()) !==
      "Draft for the existing conversation"
    )
      throw Error("Diff attachment overwrote the existing task draft");
    await page.locator(".agent-attachment summary").click();
    const attachedPreview = await page
      .locator(".agent-attachment pre")
      .innerText();
    if (
      !attachedPreview.includes("Current review context") ||
      !attachedPreview.includes("File: hello.go")
    )
      throw Error("Review context preview did not include the selected file");
    if (Buffer.byteLength(attachedPreview, "utf8") > 64000)
      throw Error("Attached diff was empty or exceeded its size limit");
    await page.getByLabel("Remove attached diff", { exact: true }).click();
    if (await page.locator(".agent-attachment").count())
      throw Error("Attached diff could not be removed from the task draft");
    await page.getByLabel("Agent task").fill("Review the attached changes");
    await page
      .getByRole("button", { name: "Attach diff for hello.go", exact: true })
      .click();
    if (
      (await page.getByLabel("Agent task").inputValue()) !==
      "Review the attached changes"
    )
      throw Error("Adding a diff changed the editable task text");
    await page.getByLabel("Agent task").fill("é".repeat(32000));
    await page.locator(".agent-task-limit").waitFor();
    if (
      !(await page
        .getByRole("button", { name: "Send task", exact: true })
        .isDisabled())
    )
      throw Error("An oversized UTF-8 task could still be sent");
    await page.getByLabel("Agent task").fill("Review the attached changes");
    const continuationStart = page.waitForResponse((r) =>
      r.url().endsWith("/api/agent/start"),
    );
    await page.getByRole("button", { name: "Send task", exact: true }).click();
    const continuationSession = await (await continuationStart).json();
    if (continuationSession.worktreePath)
      taskWorktrees.add(continuationSession.worktreePath);
    await page
      .getByText("Current diff attachment received.", { exact: true })
      .waitFor();
    await page.locator(".agent-status.completed").waitFor();
    await page
      .getByRole("button", { name: "Review changes", exact: true })
      .click();
    await page.locator(".diff-table").waitFor();
    await page.getByLabel("Comment on new line 3", { exact: true }).click();
    await page
      .getByLabel("Comment", { exact: true })
      .fill("Please explain why 42 is the right default.");
    await page
      .getByRole("button", { name: "Add comment", exact: true })
      .click();
    await page
      .getByRole("navigation", { name: "Workspace tabs" })
      .getByRole("button", { name: "Agent", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Use review feedback", exact: true })
      .click();
    if (
      !(await page.getByLabel("Agent task").inputValue()).includes(
        "Please explain why 42",
      )
    )
      throw Error("Review feedback missing from task");
    await page.getByRole("button", { name: "Send task", exact: true }).click();
    await page
      .getByText("Review feedback received in this conversation.", {
        exact: true,
      })
      .waitFor();
    await page.locator(".agent-status.completed").waitFor();
    const list = await page.evaluate(
      async (repo) =>
        (
          await fetch("/api/agent/sessions", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ agent: { repo } }),
          })
        ).json(),
      fixture,
    );
    if (list.length !== 1) throw Error("Follow-up created a separate session");
    await page
      .getByRole("button", { name: "New agent session", exact: true })
      .click();
    await page.getByLabel("Agent task").fill("Wait until I stop you");
    const stopStart = page.waitForResponse((r) =>
      r.url().endsWith("/api/agent/start"),
    );
    await page.getByRole("button", { name: "Send task", exact: true }).click();
    const stopSession = await (await stopStart).json();
    if (stopSession.worktreePath) taskWorktrees.add(stopSession.worktreePath);
    await page.getByRole("button", { name: "Stop agent", exact: true }).click();
    await page.locator(".agent-status.stopped").waitFor();
    await page.reload();
    await page
      .locator(".session-item")
      .filter({ hasText: "Change the value to 42" })
      .click();
    await page
      .getByText("Review feedback received in this conversation.", {
        exact: true,
      })
      .waitFor();
    await page
      .getByRole("button", { name: "Toggle theme", exact: true })
      .click();
    await page.screenshot({ path: "/private/tmp/hunklo-harness-light.png" });
    await page.setViewportSize({ width: 1024, height: 720 });
    await page.screenshot({ path: "/private/tmp/hunklo-harness-small.png" });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    );
    if (overflow) throw Error("Workspace overflows the window");
    if (errors.length) throw Error(errors.join("\n"));
    console.log(
      "PASS: provider configuration, API tool edit, agent output, session search and draft persistence, tool-to-diff navigation, bounded review diff attachment, review feedback, continuation, cancellation, themes and small layout.",
    );
  } finally {
    await browser.close();
    await new Promise((resolve) => mock.close(resolve));
    for (const worktree of taskWorktrees) {
      try {
        git("worktree", "remove", "--force", worktree);
      } catch {
        await fs.rm(worktree, { recursive: true, force: true });
      }
    }
    try {
      git("worktree", "prune");
    } catch {}
    await fs.rm(fixture, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
