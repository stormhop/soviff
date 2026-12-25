const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const playwright = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

const root = process.cwd();
const artifacts = path.join(root, "reports", "teams-ux");
const browserName = process.env.REVIEW_BROWSER || "chromium";

async function main() {
  const home = await fs.mkdtemp(
    path.join(os.tmpdir(), "soviff-approval-home-"),
  );
  const preview = await startTempPreview("soviff-team-approval-", {
    ...process.env,
    HOME: home,
    CODEX_HOME: path.join(home, ".codex"),
    CLAUDE_CONFIG_DIR: path.join(home, ".claude"),
  });
  const screenshots =
    process.env.REVIEW_SCREENSHOTS ||
    path.join(artifacts, `approval-${browserName}`);
  await fs.mkdir(screenshots, { recursive: true });
  const repo = path.join(preview.dir, "Atlas");
  await fs.mkdir(repo, { recursive: true });
  const binary = path.join(preview.dir, "fakeagent");
  for (const [name, target] of [
    ["soviff", path.join(preview.dir, "soviff")],
    ["fakeagent", binary],
  ])
    execFileSync("go", ["build", "-o", target, `./cmd/${name}`], {
      cwd: path.join(root, "apps", "desktop"),
    });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  execFileSync("git", [
    "-C",
    repo,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@localhost",
    "commit",
    "-q",
    "--allow-empty",
    "-m",
    "Fixture",
  ]);
  const providers = [];
  const command = `node -e "${"console.log('permission check');".repeat(18)}"`;
  const finish = {
    op: "soviff",
    args: [
      "orchestration",
      "send",
      "--type",
      "worker_done",
      "--to",
      "coordinator",
      "--task-id",
      "$taskId",
      "--dispatch-id",
      "$dispatchId",
      "--outcome",
      "succeeded",
      "--subject",
      "Report",
      "--body",
      "The requested checks passed.",
    ],
  };
  const question = "May I update the existing test expectations?";
  const answer = "Update only the expected values";
  const scenario = path.join(preview.dir, "coder.jsonl");
  await fs.writeFile(
    scenario,
    [
      {
        op: "async_question",
        text: question,
        args: [answer, "Keep the old behavior"],
        after_accept: answer,
      },
      {
        op: "approval",
        kind: "command",
        always_ask: true,
        command,
        reason: "Run the requested checks.",
      },
      { op: "text_delta", text: "The requested checks passed." },
      finish,
    ]
      .map((step) => JSON.stringify(step))
      .join("\n") + "\n",
  );
  const codex = path.join(preview.dir, "codex");
  await fs.copyFile(binary, codex);
  const agy = path.join(preview.dir, "agy");
  await fs.writeFile(path.join(preview.dir, "fixture-account"), "test");
  await fs.writeFile(
    agy,
    `#!${process.execPath}\nif (!process.argv.includes("acp")) process.exit(1);\nprocess.env.FIXTURE_AGY = "1";\nprocess.env.FIXTURE_TEAMS = "1";\nprocess.argv[2] = ${JSON.stringify(preview.dir)};\nrequire(${JSON.stringify(path.join(root, "tests", "lib", "acp-fixture.cjs"))});\n`,
    { mode: 0o700 },
  );
  providers.push({
    id: "coder",
    name: "Codex",
    kind: "codex",
    binary: codex,
    model: "gpt-6.3-astra",
    env: { SOVIFF_FAKE_SCENARIO: scenario, SOVIFF_FAKE_MODEL: "gpt-6.3-astra" },
  });
  providers.push({
    id: "antigravity",
    name: "Antigravity",
    kind: "acp",
    binary: agy,
    args: ["acp"],
    model: "large",
  });
  let browser;
  let page;
  const shot = async (name) =>
    page.screenshot({
      path: path.join(screenshots, `${name}.png`),
      animations: "disabled",
    });
  const post = async (route, data = {}) => {
    const response = await fetch(`${preview.url}/api/${route}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    const raw = await response.text();
    assert.equal(response.status, 200, `${route}: ${raw}`);
    return JSON.parse(raw);
  };
  try {
    await post("agent/configure", { agent: { providers } });
    await post("settings/set", {
      patch: {
        uiLanguage: "en",
        provider: "coder",
        automaticAgent: false,
        themeMode: "system",
        onboarding: { done: true },
        orchestrationEnabled: true,
        workspaceDirectory: path.join(preview.dir, "worktrees"),
        teams: [
          {
            id: "dev",
            name: "Development",
            version: 0,
            coordinator: {
              provider: "antigravity",
              model: "large",
              effort: "high",
            },
            implementation: {
              provider: "coder",
              model: "gpt-6.3-astra",
              effort: "low",
            },
            maxParallel: 1,
            separateWorktrees: false,
          },
        ],
        teamsVersion: 0,
        defaultTeamId: "dev",
      },
    });
    const project = await post("project/add", { path: repo });
    const [workspace] = await post("workspaces/list", {
      projectId: project.id,
    });
    browser = await playwright[browserName].launch();
    page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
      locale: "en-US",
      reducedMotion: "reduce",
      colorScheme: "light",
    });
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    page.setDefaultTimeout(15000);
    await page.goto(`${preview.url}/#/welcome?ws=${workspace.id}`);
    const input = page
      .locator("[data-native-chat-prompt-editor][contenteditable=true]:not([data-parked] *, .chat-layer[inert] *):visible")
      .first();
    await input.waitFor();
    await input.fill("Run the requested checks.");
    await page.getByRole("button", { name: "Choose a team" }).click();
    await page
      .getByRole("menuitem")
      .filter({ hasText: "Development" })
      .first()
      .click();
    const sending = page.waitForResponse("**/api/thread/send");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const response = await sending;
    assert.equal(response.status(), 200, await response.text());
    const { thread } = await response.json();
    const teamPanel = page.locator("[data-team-workers]").first();
    await teamPanel.waitFor();
    const workers = async () =>
      post("orchestration/workers", { threadId: thread.id });
    let rows = [];
    for (let attempt = 0; attempt < 120; attempt++) {
      rows = await workers();
      if (rows.some((worker) => worker.pendingApprovals?.length)) break;
      await page.waitForTimeout(150);
    }
    assert.ok(
      rows.some((worker) => worker.pendingApprovals?.length),
      JSON.stringify(rows),
    );
    const worker = rows.find((row) => row.pendingApprovals?.length);
    assert.equal(worker.threadStatus, "running");
    assert.equal(worker.pendingApprovals[0].tool, "requestUserInputAsync");
    assert.equal(worker.pendingApprovals[0].personOnly, true);
    const openChat = (id) =>
      page.goto(
        `${preview.url}/#screen=workspaces&ws=${workspace.id}&tab=chat:${id}`,
      );
    await openChat(worker.threadId);
    const card = page.getByRole("region", { name: "Agent question" });
    await card.getByText(question, { exact: true }).waitFor();
    assert.equal(
      await page.locator("[data-native-chat-question-options]").count(),
      1,
    );
    await page.addStyleTag({
      content: "textarea { field-sizing: fixed !important; }",
    });
    const reply = card.getByRole("textbox", { name: "Your answer" });
    const measure = () =>
      reply.evaluate((node) => ({
        height: node.clientHeight,
        content: node.scrollHeight,
      }));
    const emptyReply = await measure();
    await reply.fill("Keep both mechanisms for now. ".repeat(10).trim());
    const wrappedReply = await measure();
    assert.ok(wrappedReply.height >= emptyReply.height * 2);
    assert.ok(wrappedReply.content <= wrappedReply.height + 1);
    await shot("00-worker-long-answer");
    await reply.fill("First line\nSecond line\n");
    const multilineReply = await measure();
    assert.ok(multilineReply.height >= emptyReply.height * 2.9);
    assert.ok(multilineReply.content <= multilineReply.height + 1);
    await reply.fill("Keep both mechanisms for now. ".repeat(80).trim());
    const longReply = await measure();
    assert.equal(longReply.height, 128);
    assert.ok(longReply.content > longReply.height);
    await reply.fill("");
    assert.equal((await measure()).height, emptyReply.height);
    await card.getByText(answer, { exact: true }).click();
    await shot("00-worker-question");
    await card.getByRole("button", { name: "Submit" }).click();
    await card.waitFor({ state: "detached" });
    await openChat(thread.id);
    for (let attempt = 0; attempt < 120; attempt++) {
      rows = await workers();
      if (rows.some((row) => row.pendingApprovals?.[0]?.command)) break;
      await page.waitForTimeout(100);
    }
    const workerApproval = rows.flatMap(
      (worker) => worker.pendingApprovals || [],
    )[0];
    assert.equal(workerApproval.command, command);
    const request = page.locator("[data-native-chat-worker-approvals]");
    await request.waitFor();
    await request.getByRole("button", { name: "Allow", exact: true }).waitFor();
    await request.getByRole("button", { name: "Deny", exact: true }).waitFor();
    await request.getByText(command, { exact: true }).waitFor();
    assert.equal(await request.locator("details").count(), 0);
    const teamToggle = teamPanel.locator("[aria-expanded]").first();
    if ((await teamToggle.getAttribute("aria-expanded")) === "true")
      await teamToggle.click();
    assert.equal(await teamToggle.getAttribute("aria-expanded"), "false");
    assert.equal(await page.locator(".ws-permission").count(), 0);
    await shot("01-collapsed-team-approval");
    await page.getByRole("button", { name: "Not now", exact: true }).click();
    const sidebarApproval = page
      .locator(".ws-permission")
      .filter({ hasText: "Permission requested by" })
      .first();
    await sidebarApproval.waitFor();
    await page
      .getByRole("button", { name: "Show deferred requests (1)" })
      .click();
    await request.getByRole("button", { name: "Deny", exact: true }).waitFor();
    await request.getByRole("button", { name: "Not now" }).click();
    await sidebarApproval.waitFor();
    assert.equal(
      await sidebarApproval
        .getByRole("button", { name: "Allow", exact: true })
        .count(),
      0,
    );
    await sidebarApproval.locator("summary").click();
    await sidebarApproval
      .locator(".ws-permission-details > code")
      .filter({ hasText: command })
      .waitFor();
    await sidebarApproval
      .getByRole("button", { name: "Allow", exact: true })
      .waitFor();
    await shot("02-deferred-full-command");
    await sidebarApproval.locator("summary").click();
    const secondChat = await post("chat/create", {
      workspaceId: workspace.id,
      title: "Another chat",
      provider: "coder",
    });
    await page.goto(
      `${preview.url}/#screen=workspaces&ws=${workspace.id}&tab=chat:${secondChat.id}`,
    );
    await page
      .getByRole("tab", { name: secondChat.title, selected: true })
      .waitFor();
    const compactApproval = page.locator(".ws-permission").first();
    await compactApproval.waitFor();
    assert.equal(await compactApproval.locator("details[open]").count(), 0);
    await compactApproval
      .locator("summary")
      .filter({ hasText: "Permission requested by Codex" })
      .waitFor();
    assert.ok((await compactApproval.boundingBox()).height < 70);
    await page.emulateMedia({ colorScheme: "dark" });
    await shot("03-switched-chat-compact-sidebar");
    await compactApproval.locator("summary").click();
    await compactApproval
      .getByRole("button", { name: "Allow", exact: true })
      .click();
    await compactApproval.waitFor({ state: "detached" });
    let state;
    for (let i = 0; i < 120; i++) {
      rows = await workers();
      state = await post("thread/get", { id: thread.id });
      if (
        rows[0]?.status === "succeeded" &&
        state.turns[1]?.status === "completed"
      )
        break;
      await page.waitForTimeout(100);
    }
    assert.equal(rows[0]?.status, "succeeded");
    assert.equal(state.turns.length, 2);
    assert.equal(state.turns[1].status, "completed");
    assert.match(JSON.stringify(state.items), /Received team report/);
    await fs.writeFile(
      scenario,
      [
        { op: "approval", kind: "command", always_ask: true, command },
        { op: "text_delta", text: "Decision received." },
      ]
        .map((s) => JSON.stringify(s))
        .join("\n"),
    );
    for (let i = 1; i <= 2; i++) {
      const other = await post("chat/create", {
        workspaceId: workspace.id,
        title: "Command " + i,
        provider: "coder",
      });
      await post("thread/send", {
        repo,
        id: other.id,
        prompt: "Run command " + i,
      });
    }
    const group = page.locator(".ws-permission-group").first();
    await group.getByText("Permission requests (2)", { exact: true }).waitFor();
    assert.equal(await group.locator(".ws-permission:visible").count(), 0);
    await shot("04-group");
    await group.locator(":scope > summary").click();
    await group.locator(".ws-permission").nth(1).waitFor();
    await group.locator(".ws-permission summary").first().click();
    await group.getByRole("button", { name: "Deny", exact: true }).click();
    await group.waitFor({ state: "detached" });
    await compactApproval.waitFor();
    assert.equal(await compactApproval.locator("details[open]").count(), 0);
    await shot("05-single");
    const config = await post("settings/get");
    const saved = config.teams.find((t) => t.id === "dev");
    await fs.writeFile(
      scenario,
      [
        {
          op: "error",
          code: "content_policy_violation",
          message: "This content was flagged for possible cybersecurity risk.",
        },
        { op: "turn_separator" },
        {
          op: "team_result",
          kind: "succeeded",
          text: "Updated the documentation.",
        },
      ]
        .map((step) => JSON.stringify(step))
        .join("\n"),
    );
    const declined = await post("thread/send", {
      repo,
      workspaceId: workspace.id,
      teamId: saved.id,
      teamVersion: saved.version,
      prompt: "Document the export feature.",
      settings: { mode: "ask" },
    });
    const owner = declined.thread.id;
    await openChat(owner);
    const alert = page
      .locator("[data-team-issue]")
      .filter({ hasText: "Provider declined" });
    await alert.waitFor();
    assert.equal(
      await alert.getByRole("button", { name: "Retry", exact: true }).count(),
      0,
    );
    const [old] = await post("orchestration/workers", { threadId: owner });
    assert.equal(old.refused, true);
    await shot("06-declined");
    await openChat(old.threadId);
    await page
      .getByRole("button", { name: "Clarify task", exact: true })
      .click();
    const text = page
      .locator(
        '[data-chat-thread="' +
          old.threadId +
          '"] [data-native-chat-prompt-editor]',
      )
      .first();
    await text.fill("Please only correct the spelling in README.md.");
    await shot("07-clarify");
    const clarify = page.waitForResponse("**/api/orchestration/team-clarify");
    await text.press("Enter");
    const answerResponse = await clarify;
    assert.equal(answerResponse.status(), 200, await answerResponse.text());
    await openChat(owner);
    const panel = page.locator(
      '[data-chat-thread="' + owner + '"] [data-team-workers]',
    );
    await panel.waitFor();
    await page
      .locator('[data-chat-thread="' + owner + '"]')
      .getByText("Received team report.", { exact: true })
      .waitFor();
    await panel.locator("[data-team-issue]").waitFor({ state: "detached" });
    const attempts = await post("orchestration/workers", { threadId: owner });
    assert.equal(attempts.length, 2);
    assert.equal(attempts[1].taskId, old.taskId);
    assert.equal(attempts[1].threadId, old.threadId);
    assert.equal(attempts[1].status, "succeeded");
    await shot("08-resolved");
    assert.deepEqual(pageErrors, []);
    console.log(`Team approval smoke passed: ${browserName}`);
  } catch (error) {
    if (page) {
      await page
        .screenshot({
          path: path.join(screenshots, "failure.png"),
          fullPage: true,
        })
        .catch(() => {});
      console.error(
        (
          await page
            .locator("body")
            .innerText()
            .catch(() => "")
        ).slice(-2500),
      );
    }
    throw error;
  } finally {
    await browser?.close();
    await preview.close();
    await fs.rm(home, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
