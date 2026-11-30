const { chromium, webkit } = require(
  process.env.PLAYWRIGHT_MODULE || "playwright",
);
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs/promises");
const { execFileSync } = require("node:child_process");
const os = require("node:os");
const path = require("node:path");

(async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "hunklo-provider-test-"));
  const repo = path.join(dir, "checkout");
  await fs.mkdir(repo);
  execFileSync("git", ["init", "-q", repo]);
  const apiServer = http.createServer((request, response) => {
    if (request.url !== "/v1/models") {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({
      data: Array.from({ length: 120 }, (_, index) => ({ id: `fixture-api-model-${index}` })),
    }));
  });
  await new Promise((resolve) => apiServer.listen(0, "127.0.0.1", resolve));
  const apiURL = `http://127.0.0.1:${apiServer.address().port}/v1`;
  const fixtures = [
    {
      id: "codex",
      name: "Codex CLI",
      status: "login status",
      reply: {
        type: "item.completed",
        item: { type: "agent_message", text: "Codex fixture finished" },
      },
    },
    {
      id: "claude",
      name: "Claude Code",
      status: "auth status --json",
      reply: { type: "result", result: "Claude fixture finished" },
    },
  ];
  for (const fixture of fixtures) {
    const program = [
      "#!/usr/bin/env node",
      "const fs = require('node:fs');",
      "const args = process.argv.slice(2);",
      "if (args.length === 1 && args[0] === '--version') { process.stdout.write('1.0.0\\n'); process.exit(0); }",
      "if (args.join(' ') === " + JSON.stringify(fixture.status) + ") {",
      "  if (fs.existsSync(process.argv[1] + '.signed-out')) { process.stdout.write(JSON.stringify({ loggedIn: false }) + '\\n'); process.exit(1); }",
      "  process.stdout.write(" + JSON.stringify(fixture.id === 'claude' ? '{\"loggedIn\":true}' : 'Logged in') + " + '\\n'); process.exit(0);",
      "}",
      "if (args[0] === 'app-server') {",
      "  let input = ''; process.stdin.setEncoding('utf8');",
      "  process.stdin.on('data', (chunk) => { input += chunk; let newline; while ((newline = input.indexOf('\\n')) >= 0) {",
      "    const request = JSON.parse(input.slice(0, newline)); input = input.slice(newline + 1);",
      "    if (request.method === 'initialize') process.stdout.write(JSON.stringify({ id: request.id, result: {} }) + '\\n');",
      "    if (request.method === 'model/list') process.stdout.write(JSON.stringify({ id: request.id, result: { models: [{ id: 'fixture-next-model' }, ...Array.from({ length: 120 }, (_, index) => ({ id: 'fixture-codex-model-' + index }))] } }) + '\\n');",
      "  } }); return;",
      "}",
      "if (args.includes('--input-format') && args.includes('stream-json')) {",
      "  process.stdin.setEncoding('utf8');",
      "  process.stdin.once('data', () => process.stdout.write(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: 'hunklo-model-discovery', response: { models: Array.from({ length: 120 }, (_, index) => ({ value: 'fixture-claude-model-' + index })) } } }) + '\\n'));",
      "  return;",
      "}",
      "let prompt = ''; process.stdin.setEncoding('utf8');",
      "process.stdin.on('data', (chunk) => { prompt += chunk; });",
      "process.stdin.on('end', () => {",
      "  fs.writeFileSync(process.argv[1] + '.args', args.join('\\n') + '\\n');",
      "  fs.writeFileSync(process.argv[1] + '.prompt', prompt);",
      "  process.stdout.write(" + JSON.stringify(JSON.stringify(fixture.reply)) + " + '\\n');",
      "});",
      "",
    ].join('\n');
    await fs.writeFile(path.join(dir, fixture.id), program, { mode: 0o700 });
  }
  const browser = await (
    process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium
  ).launch();
  try {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 800 },
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const assertHitTarget = async (locator) => {
      assert.equal(
        await locator.evaluate((element) => {
          const rect = element.getBoundingClientRect();
          const target = document.elementFromPoint(
            rect.left + rect.width / 2,
            rect.top + rect.height / 2,
          );
          return !!target && (target === element || element.contains(target));
        }),
        true,
      );
    };
    const tabs = page.getByRole("navigation", { name: "Workspace tabs" });
    await page.goto(process.env.REVIEW_URL || "http://127.0.0.1:7421");
    await page.locator(".branch, .modal").first().waitFor();
    if (await page.getByRole("dialog", { name: "Open repository" }).isVisible())
      await page
        .getByRole("button", { name: "Configure providers", exact: true })
        .click();
    else
      await tabs
        .getByRole("button", { name: "Providers", exact: true })
        .click();
    let conversationID;
    for (const [i, fixture] of fixtures.entries()) {
      if (i)
        await tabs
          .getByRole("button", { name: "Providers", exact: true })
          .click();
      await page
        .locator(".provider-entry")
        .filter({ hasText: fixture.name })
        .first()
        .click();
      const binary = path.join(dir, fixture.id);
      await page.getByLabel("CLI executable").fill(binary);
      if (fixture.id === "claude") {
        await fs.writeFile(binary + ".signed-out", "");
        await page
          .getByRole("button", { name: "Test connection", exact: true })
          .click();
        await page
          .getByRole("alert")
          .filter({ hasText: "not signed in" })
          .waitFor();
        assert.equal(
          await page.getByRole("button", { name: "Copy command" }).isVisible(),
          true,
        );
        await fs.unlink(binary + ".signed-out");
      }
      const response = page.waitForResponse((r) =>
        r.url().endsWith("/api/agent/check-provider"),
      );
      await page
        .getByRole("button", { name: "Test connection", exact: true })
        .click();
      const probe = await (await response).json();
      assert.equal(probe.ok, true, probe.detail);
      assert.equal(probe.executable, binary);
      await page.getByText(probe.detail, { exact: true }).first().waitFor();
      await page
        .getByRole("button", { name: "Save changes", exact: true })
        .click();
      const use = page.getByRole("button", {
        name: "Use in agent",
        exact: true,
      });
      await use.waitFor();
      if (i) {
        await page.getByRole("button", { name: "Toggle theme" }).click();
        await page.setViewportSize({ width: 940, height: 620 });
        assert.equal(
          await page.evaluate(
            () => document.documentElement.scrollWidth > innerWidth,
          ),
          false,
        );
        await page.screenshot({
          path: "/private/tmp/hunklo-provider-claude-small.png",
        });
      } else {
        await page.screenshot({
          path: "/private/tmp/hunklo-provider-codex.png",
        });
      }
      await use.click();
      if (!i) {
        const picker = page.getByRole("dialog", { name: "Open repository" });
        if (!(await picker.isVisible()))
          await page.locator(".repo-picker").click();
        await picker.getByLabel("Repository path", { exact: true }).fill(repo);
        await picker
          .getByRole("button", { name: "Open repository", exact: true })
          .click();
        await picker.waitFor({ state: "hidden" });
      }
      const discovery = page.waitForResponse((r) =>
        r.url().endsWith("/api/agent/models"),
      );
      const discoveredModel = page.getByRole("button", {
        name: "Choose model",
        exact: true,
      });
      await discoveredModel.click();
      const catalog = await (await discovery).json();
      assert.equal(catalog.ok, true, catalog.detail);
      assert.equal(catalog.models.length, fixture.id === "codex" ? 121 : 120);
      const modelSearch = page.getByRole("searchbox", {
        name: "Search models",
      });
      await assertHitTarget(modelSearch);
      await assertHitTarget(page.getByRole("option").nth(1));
      const lastModel = page.getByRole("option").last();
      await lastModel.scrollIntoViewIfNeeded();
      await assertHitTarget(lastModel);
      await modelSearch.fill("model-119");
      await page
        .getByRole("option", { name: "fixture-" + fixture.id + "-model-119" })
        .click();
      await page.getByLabel("Agent task").fill("Reply with the fixture result");
      assert.equal(
        (
          await page
            .getByRole("button", { name: "Choose provider", exact: true })
            .innerText()
        ).trim(),
        fixture.name,
      );
      const started = page.waitForResponse((r) =>
        r.url().endsWith("/api/agent/start"),
      );
      await page
        .getByRole("button", { name: "Send task", exact: true })
        .click();
      conversationID = (await (await started).json()).id;
      assert.ok(conversationID);
      const reply = fixture.reply.item?.text || fixture.reply.result;
      await page.getByText(reply, { exact: true }).waitFor();
      await page.locator(".agent-status.completed").waitFor();
    }
    const provider = page.getByRole("button", {
      name: "Choose provider",
      exact: true,
    });
    const model = page.getByRole("button", {
      name: "Choose model",
      exact: true,
    });
    const task = page.getByLabel("Agent task");
    if ((await page.locator("html").getAttribute("data-theme")) === "light")
      await page.getByRole("button", { name: "Toggle theme" }).click();
    await model.click();
    await page.getByRole("searchbox", { name: "Search models" }).press("Escape");
    assert.equal(await model.getAttribute("aria-expanded"), "false");
    await task.fill("Continue the same conversation with the other CLI.");
    await provider.click();
    const menu = await page
      .getByRole("listbox", { name: "Providers", exact: true })
      .boundingBox();
    await assertHitTarget(page.getByRole("option", { name: /Codex CLI/ }));
    const toolbar = await page.locator(".agent-composer-toolbar").boundingBox();
    assert.ok(
      menu &&
        toolbar &&
        menu.y >= 0 &&
        menu.y + menu.height <= toolbar.y + toolbar.height,
    );
    await page.screenshot({
      path: "/private/tmp/hunklo-composer-switch.png",
      animations: "disabled",
      clip: {
        x: toolbar.x - 10,
        y: menu.y - 8,
        width: toolbar.width + 20,
        height: toolbar.y + toolbar.height - menu.y + 18,
      },
    });
    await page.getByRole("option", { name: /Codex CLI/ }).click();
    await model.click();
    await page.getByText("Enter model ID manually", { exact: true }).click();
    await page
      .getByRole("textbox", { name: "Custom model ID" })
      .fill("fixture-next-model");
    await page.getByRole("textbox", { name: "Custom model ID" }).press("Enter");
    await tabs.getByRole("button", { name: "Providers", exact: true }).click();
    await page.getByRole("button", { name: "Add connection", exact: true }).click();
    await page.getByRole("button", { name: /OpenAI compatible/ }).click();
    await page.getByLabel("API base URL").fill(apiURL);
    const apiDiscovery = page.waitForResponse((r) =>
      r.url().endsWith("/api/agent/models"),
    );
    await page.getByRole("button", { name: "Choose provider model" }).click();
    const apiCatalog = await (await apiDiscovery).json();
    assert.equal(apiCatalog.ok, true, apiCatalog.detail);
    assert.equal(apiCatalog.models.length, 120);
    await assertHitTarget(page.getByRole("searchbox", { name: "Search available models" }));
    await page
      .getByRole("searchbox", { name: "Search available models" })
      .fill("fixture-api-model-119");
    await page
      .getByRole("option", { name: "fixture-api-model-119" })
      .click();
    await page.getByRole("button", { name: "Save connection", exact: true }).click();
    await tabs.getByRole("button", { name: "Agent", exact: true }).click();
    await page.reload();
    await page.locator(".agent-status.completed").waitFor();
    assert.equal((await provider.innerText()).trim(), "Codex CLI");
    assert.equal((await model.innerText()).trim(), "fixture-next-model");
    assert.equal(
      await task.inputValue(),
      "Continue the same conversation with the other CLI.",
    );
    const started = page.waitForResponse((r) =>
      r.url().endsWith("/api/agent/start"),
    );
    await page.getByRole("button", { name: "Send task", exact: true }).click();
    const switched = await (await started).json();
    assert.equal(switched.id, conversationID);
    assert.equal(switched.model, "fixture-next-model");
    await page.locator(".agent-status.completed").waitFor();
    await page
      .locator(".agent-message.assistant")
      .filter({ hasText: "Codex fixture finished" })
      .waitFor();
    assert.deepEqual(
      await page
        .locator(".agent-message.assistant .agent-message-label")
        .allTextContents()
        .then((labels) =>
          labels.map((label) =>
            label.startsWith("Claude Code")
              ? "claude"
              : label.startsWith("Codex CLI")
                ? "codex"
                : label,
          ),
        ),
      ["claude", "codex"],
    );
    const args = (await fs.readFile(path.join(dir, "codex.args"), "utf8"))
      .trim()
      .split("\n");
    assert.equal(args[args.indexOf("--model") + 1], "fixture-next-model");
    const context = await fs.readFile(path.join(dir, "codex.prompt"), "utf8");
    assert.match(context, /Claude fixture finished/);
    assert.match(context, /Continue the same conversation with the other CLI/);
    assert.deepEqual(errors, []);
    console.log(
      "PASS: configure without a repository, check both CLI sign-ins, save, switch provider, switch CLI and model inside a conversation, preserve draft and history after reload, compact light layout.",
    );
  } finally {
    await browser.close();
    await new Promise((resolve) => apiServer.close(resolve));
    await fs.rm(dir, { force: true, recursive: true });
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
