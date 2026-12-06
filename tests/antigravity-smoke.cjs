const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { openChat, openWorkspaceChat, post } = require("./lib/workspace-smoke.cjs");

(async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "hunklo-agy-"));
  const bin = path.join(dir, ".local", "bin");
  let preview, browser;
  try {
    await fs.mkdir(bin, { recursive: true });
    const quota = {
      groups: [
        {
          name: "Gemini models",
          buckets: [
            {
              name: "Weekly",
              window: "weekly",
              remaining_fraction: 0.33,
              reset_time: new Date(Date.now() + 82 * 3600000).toISOString(),
            },
          ],
        },
      ],
    };
    quota.groups[0].buckets.push({
      name: "Five hour limit remaining", window: "5h", remaining_fraction: 1,
      reset_time: new Date(Date.now() + 4 * 3600000).toISOString(),
    });
    quota.groups.push({
      name: "Claude and GPT models",
      buckets: ["weekly", "5h"].map(window => ({
        window, remaining_fraction: 1, reset_time: new Date(Date.now() - 60000).toISOString(),
      })),
    });
    await fs.writeFile(
      path.join(bin, "agy"),
      `#!${process.execPath}
if (process.env.AGY_CLI_DISABLE_AUTO_UPDATE !== "true") process.exit(1);
const profile = process.env.HOME;
const settings = process.argv[2] === "--settings" ? JSON.parse(process.argv.splice(2, 2)[1]) : null;
const args = process.argv.slice(2).join(" ");
if (args === "--version") console.log("1.5.23");
else if (args === "usage --json") {
  if (!require("node:fs").existsSync(require("node:path").join(profile,"fixture-account"))) {
    console.error("Please sign in to view account usage.");
    process.exit(1);
  }
  const quota = ${JSON.stringify(quota)};
  if (process.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE === "true") quota.groups[0].buckets[0].remaining_fraction=0.8;
  setTimeout(() => console.log(JSON.stringify(quota)), 400);
}
else if (process.argv[2] === "acp") {
  if (settings) require("node:assert/strict").deepEqual(settings.trustedWorkspaces, [process.cwd()]);
  process.env.FIXTURE_AGY="1";
  process.argv[2] = profile;
  require(${JSON.stringify(path.resolve("tests/lib/acp-fixture.cjs"))});
} else process.exit(1);
`,
      { mode: 0o700 },
    );
    await fs.writeFile(path.join(bin, "claude"), "#!/bin/sh\nexit 1\n", {
      mode: 0o700,
    });
    await fs.writeFile(
      path.join(bin, "codex"),
      `#!${process.execPath}
if (process.argv[2] === "--version") console.log("codex-cli 0.173.0");
else if (process.argv[2] === "login") console.log("Logged in");
else if (process.argv[2] === "app-server") {
  const limits = {rateLimits:{planType:"prolite",primary:{usedPercent:28,windowDurationMins:10080,resetsAt:Math.round(Date.now()/1000)+163.5*3600}}};
  const models = {data:[{id:"gpt-6.1-terra",model:"gpt-6.1-terra",displayName:"GPT-6.1 Terra",isDefault:true}]};
  require("node:readline").createInterface({input:process.stdin}).on("line", line=>{
    const m=JSON.parse(line);
    if (m.id!==undefined) console.log(JSON.stringify({id:m.id,result:m.method==="account/rateLimits/read"?limits:m.method==="model/list"?models:{}}));
  });
} else process.exit(1);
`,
      { mode: 0o700 },
    );
    const repo = path.join(dir, "Project");
    execFileSync("git", ["init", "-q", "-b", "main", repo]);
    execFileSync("git", [
      "-C",
      repo,
      "-c",
      "user.email=test@example.invalid",
      "-c",
      "user.name=Test",
      "commit",
      "-q",
      "--allow-empty",
      "-m",
      "Initial",
    ]);
    preview = await startTempPreview("hunklo-agy-preview-", {
      ...process.env,
      HOME: dir,
      PATH: bin + path.delimiter + process.env.PATH,
    });
    const useWebKit = process.env.REVIEW_BROWSER === "webkit";
    browser = await (useWebKit ? webkit : chromium).launch({
      executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
    });
    const page = await browser.newPage({
      viewport: { width: 1280, height: 820 },
      deviceScaleFactor: 2,
    });
    page.setDefaultTimeout(15000);
    await post(preview.url, "settings/set", {
      patch: { themeMode: "dark", uiLanguage: "en", checkAgentCliUpdates: false, provider: "codex" },
    });
    const agents = await post(preview.url, "agent/providers");
    const agent = agents.find((p) => p.id === "antigravity");
    const codex = agents.find((p) => p.id === "codex");
    assert.ok(agent.ready);
    assert.ok(codex.ready);
    const codexModels = await post(preview.url, "agent/models", {
      agent: { providers: [codex], cwd: repo },
    });
    assert.ok(codexModels.models.includes("gpt-6.1-terra"));
    assert.deepEqual(agent.args, ["acp"]);
    assert.equal(
      (await post(preview.url, "settings/agents"))[agent.id],
      "1.5.23",
    );
    const { composer, route, thread, workspace } = await openChat(page, preview.url, repo, {
      provider: agent.id,
      model: "large",
      settings: { mode: "ask" },
    });
    await page.goto(preview.url + "/#screen=settings&sec=agents");
    const row = page.getByRole("button", { name: agent.name, exact: true });
    if ((await row.getAttribute("aria-expanded")) !== "true") await row.click();
    await page.getByRole("button", { name: "Sign in to fixture" }).waitFor();
    await fs.writeFile(path.join(dir, "fixture-account"), "signed in from the CLI");
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page
      .getByText("Sign in required", { exact: true })
      .waitFor({ state: "detached" });
    const shots = path.resolve("reports/antigravity", useWebKit ? "webkit" : ".");
    await fs.mkdir(shots, { recursive: true });
    await page.getByRole("button", {name: "Usage", exact: true}).getByText("67%", {exact: true}).waitFor();
    const discoveryRefresh = page.getByRole("button", { name: /^Refresh(ing…)?$/ }).first();
    await discoveryRefresh.click();
    await discoveryRefresh.locator("svg.animate-spin").waitFor();
    assert.equal(await discoveryRefresh.getAttribute("aria-busy"), "true");
    assert.equal(await discoveryRefresh.locator("svg").evaluate((icon) => getComputedStyle(icon).animationName), "spin");
    await discoveryRefresh.screenshot({path: path.join(shots, "agent-refresh.png")});
    await discoveryRefresh.locator("svg.animate-spin").waitFor({state: "detached"});
    const card = page.locator('[data-agent-row="antigravity"]');
    await card.screenshot({ path: path.join(shots, "settings.png") });
    const permissionSaved = page.waitForResponse(
      (response) =>
        response.url().endsWith("/api/settings/set") &&
        response.request().postDataJSON().patch.agentPermissionOverrides?.[
          agent.id
        ] === "own",
    );
    await card
      .getByRole("button", {
        name: "Remove --dangerously-skip-permissions",
        exact: true,
      })
      .click();
    await card
      .getByRole("combobox", { name: "Permissions" })
      .getByText("Agent's own settings")
      .waitFor();
    assert.ok((await permissionSaved).ok());
    assert.equal(
      (await post(preview.url, "settings/get")).agentPermissionOverrides[
        agent.id
      ],
      "own",
    );
    await card.getByRole("combobox", { name: "Permissions" }).click();
    await page.getByRole("option", { name: /^Same as all agents/ }).click();
    await card
      .getByRole("button", {
        name: "Remove --dangerously-skip-permissions",
        exact: true,
      })
      .waitFor();
    for (const [label, text] of [
      ["Arguments", "--fixture-option"],
      ["Environment variables", "EDITOR_PROFILE=demo"],
    ]) {
      const field = card.getByRole("textbox", { name: label });
      await field.fill(text);
      await field.press("Enter");
      if (label === "Arguments")
        await card
          .getByRole("button", { name: "Remove " + text, exact: true })
          .waitFor();
      else
        await card
          .getByRole("button", { name: "Reset environment variables" })
          .waitFor();
    }
    await card.getByRole("combobox", { name: "Reasoning effort" }).click();
    await page.getByRole("option", { name: "High", exact: true }).click();
    await card.getByRole("button", { name: "Remove --effort high" }).waitFor();
    await page.reload();
    if ((await row.getAttribute("aria-expanded")) !== "true") await row.click();
    await card
      .getByRole("button", { name: "Reset environment variables" })
      .waitFor();
    await page.goto(route);
    const modelButton = page.getByRole("button", { name: "Model", exact: true });
    await modelButton.click();
    const largeModel = page.getByRole("option", { name: "Gemini 4 Neon", exact: true });
    await largeModel.waitFor();
    assert.equal(await page.getByRole("option", { name: /^More models/ }).count(), 0);
    assert.equal(await page.getByRole("option", { name: "Orchestrator (Argon)", exact: true }).count(), 1);
    assert.equal(await page.getByRole("option", { name: "Gemini 4 Hydrogen", exact: true }).count(), 1);
    assert.equal(await page.getByRole("option", { name: "Claude Sonnet 5.5", exact: true }).count(), 1);
    await page.screenshot({ path: path.join(shots, "model-picker.png"), animations: "disabled" });
    const search = page.getByPlaceholder("Search models");
    await search.fill("GPT-6.1 Terra");
    await page.getByText("No models match your search.", { exact: true }).waitFor();
    await search.fill("");
    await largeModel.waitFor();
    await page.evaluate(({ repo, id }) => {
      localStorage.setItem(`agent-draft:${repo}:${id}`, JSON.stringify({
        prompt: "Review this workspace",
        route: { provider: "codex", model: "gpt-6.1-terra" },
      }));
    }, { repo: thread.repo, id: thread.id });
    await page.reload();
    await composer.getByText("Review this workspace", { exact: true }).waitFor();
    await modelButton.click();
    assert.match(await modelButton.innerText(), /^Gemini 4 Neon\b/);
    const effortGroup = page.getByRole("radiogroup", { name: "Reasoning effort" });
    await effortGroup.getByRole("radio", { name: "Extra high", exact: true }).waitFor();
    assert.deepEqual(await effortGroup.getByRole("radio").allTextContents(), ["Low", "Med", "High", "XHigh"]);
    await effortGroup.getByRole("radio", { name: "Extra high", exact: true }).click();
    await composer.fill("Review this workspace");
    await composer.press("Enter");
    await page
      .getByRole("region", { name: "Approval request" })
      .getByRole("button", { name: /^Allow(?:\s|$)/ })
      .click();
    await page
      .locator("[data-native-chat-message-author='agent']:visible", {
        hasText: "Permission granted for large",
      })
      .waitFor();
    const saved = JSON.parse(
      await fs.readFile(path.join(dir, "turn-options.json"), "utf8"),
    );
    assert.deepEqual(Object.fromEntries(saved.options), {
      model: "large",
      mode: "default",
      reasoning: "xhigh",
    });
    assert.equal(saved.environment, "demo");
    assert.ok(saved.args.includes("--fixture-option"));
    assert.equal((await post(preview.url, "thread/get", { id: thread.id })).thread.provider, agent.id);
    await page.getByRole("button", { name: "Model", exact: true }).click();
    await page.getByRole("option", { name: "Claude Sonnet 5.5", exact: true }).click();
    assert.deepEqual(await effortGroup.getByRole("radio").allTextContents(), ["Low", "Med", "High", "XHigh"]);
    await effortGroup.getByRole("radio", { name: "Extra high", exact: true }).click();
    await composer.fill("Continue with Sonnet");
    await composer.press("Enter");
    await page
      .getByRole("region", { name: "Approval request" })
      .getByRole("button", { name: /^Allow(?:\s|$)/ })
      .click();
    await page
      .locator("[data-native-chat-message-author='agent']:visible", {
        hasText: "Permission granted for sonnet:xhigh",
      })
      .waitFor();
    const sonnet = JSON.parse(await fs.readFile(path.join(dir, "turn-options.json"), "utf8"));
    assert.deepEqual(Object.fromEntries(sonnet.options), { model: "sonnet:xhigh", mode: "default" });
    const status = page.getByLabel("Status bar", { exact: true });
    const usage = status.getByRole("button", { name: "Usage", exact: true });
    await usage.click();
    const menu = page.getByRole("menu", { name: "Usage", exact: true });
    await menu.getByRole("menuitem", { name: "Antigravity usage" }).waitFor();
    await menu.getByText("· Prolite", { exact: false }).waitFor();
    await menu.screenshot({ path: path.join(shots, "usage.png") });
    const agyRow = menu.getByRole("menuitem", { name: "Antigravity usage" });
    const panel = page.getByRole("menu", { name: "Antigravity usage", exact: true });
    const weekly = panel.getByRole("meter", { name: "Gemini · Weekly", exact: true });
    await agyRow.hover();
    await weekly.waitFor();
    assert.equal(await weekly.getAttribute("aria-valuenow"), "67");
    assert.deepEqual(await panel.getByRole("meter").evaluateAll(els => els.map(el => el.getAttribute("aria-label"))),
      ["Gemini · Weekly", "Gemini · 5h", "Claude/GPT · Weekly", "Claude/GPT · 5h"]);
    await panel.getByText("Updated just now", {exact: true}).waitFor();
    assert.equal(await panel.getByText(/Resets now/).count(), 2);
    await panel.evaluate(el => Promise.all(el.getAnimations().map(anim => anim.finished)));
    const parentBox = await menu.boundingBox();
    const panelBox = await panel.boundingBox();
    assert.equal(Math.round(panelBox.width), 440);
    assert.ok(panelBox.x >= parentBox.x + parentBox.width - 1);
    const left = Math.floor(parentBox.x), top = Math.floor(Math.min(parentBox.y, panelBox.y));
    await page.screenshot({path: path.join(shots, "usage-hover.png"), animations: "disabled", clip: {
      x: left, y: top, width: Math.ceil(panelBox.x + panelBox.width - left),
      height: Math.ceil(Math.max(parentBox.y + parentBox.height, panelBox.y + panelBox.height) - top),
    }});
    const toggle = panel.getByRole("menuitem", {name: "Switch quota display"});
    await toggle.click();
    assert.equal(await weekly.getAttribute("aria-valuenow"), "33");
    await toggle.click();
    await menu.getByRole("menuitem", { name: "Codex usage" }).hover();
    await page.getByRole("menu", {name: "Codex usage", exact: true}).getByRole("meter", {name: "Weekly"}).waitFor();
    await agyRow.focus();
    await page.keyboard.press("ArrowRight");
    await weekly.waitFor();
    await page.keyboard.press("ArrowLeft");
    const compactHeight = (await menu.boundingBox()).height;
    await menu.getByRole("radio", { name: "Detailed", exact: true }).click();
    const windows = menu.getByRole("group", {name: "Antigravity quota windows"});
    await windows.getByText("Gemini models · Five hour limit", {exact: true}).waitFor();
    assert.ok((await menu.boundingBox()).height > compactHeight);
    await menu.screenshot({path: path.join(shots, "usage-detailed.png")});
    await status.click({position: {x: 2, y: 12}});
    await menu.waitFor({state: "detached"});
    await usage.getByText("28% 6d 19h", {exact: true}).waitFor();
    const agySegment = usage.locator('[data-provider="antigravity"]');
    assert.deepEqual(await agySegment.locator("[data-quota-group]").allTextContents(), ["Gemini", "Claude/GPT"]);
    assert.match(await agySegment.innerText(), /Gemini\s*0% 5h\s*·\s*67% wk\s*Claude\/GPT\s*0% 5h\s*·\s*0% wk/);
    const bars = usage.locator(".usage-footer-meter");
    assert.deepEqual(await bars.evaluateAll(els => els.map(el => [el.clientWidth, el.clientHeight])), [[48, 6], [48, 6]]);
    await page.mouse.move(800, 360);
    await status.screenshot({path: path.join(shots, "footer-detailed.png")});
    await page.setViewportSize({width: 620, height: 820});
    await page.waitForFunction(() => !document.querySelector('button[aria-label="Usage"] .usage-footer-meter'));
    await usage.click();
    await menu.getByRole("menuitem", { name: "Antigravity usage" }).hover();
    await weekly.waitFor();
    await page.keyboard.press("Escape");
    if (await menu.isVisible()) await page.keyboard.press("Escape");
    await page.setViewportSize({width: 1280, height: 820});
    await usage.getByText("28% 6d 19h", {exact: true}).waitFor();
    await page.reload();
    await usage.click();
    assert.equal(await menu.getByRole("radio", {name: "Detailed"}).getAttribute("aria-checked"), "true");
    await menu
      .getByText("Gemini models · Weekly", { exact: false })
      .first()
      .waitFor();
    await menu.getByRole("radio", { name: "Compact", exact: true }).click();
    await menu.getByRole("menuitem", { name: "Switch quota display" }).click();
    await menu.getByText("33%", { exact: true }).waitFor();
    await menu.getByRole("menuitem", { name: "Antigravity usage" }).hover();
    await page
      .locator('[data-slot="dropdown-menu-sub-content"]')
      .getByRole("meter", {name: "Gemini · Weekly"})
      .waitFor();
    await page.keyboard.press("Escape");
    if (await menu.isVisible()) await page.keyboard.press("Escape");
    const refresh = status.getByRole("button", { name: "Refresh usage" });
    await refresh.click();
    const spinning = refresh.locator("svg.animate-spin");
    await spinning.waitFor();
    assert.equal(await refresh.isDisabled(), true);
    assert.equal(
      await spinning.evaluate((el) => getComputedStyle(el).animationName),
      "spin",
    );
    await status.screenshot({ path: path.join(shots, "refresh.png") });
    await spinning.waitFor({ state: "detached" });
    assert.equal(await refresh.isEnabled(), true);
    const stats = await post(preview.url, "stats/read", {
      days: 7,
      provider: "antigravity",
    });
    assert.equal(stats.windows[0].usedPercent, 67);
    await usage.click();
    await menu
      .getByRole("menuitem", { name: "Usage details & history" })
      .click();
    await page
      .getByRole("heading", { name: "Stats & Usage", exact: true })
      .waitFor();
    await usage.click();
    await menu.getByRole("menuitem", { name: "Manage Accounts…" }).click();
    await page.getByRole("heading", { name: "AI Provider Accounts", exact: true }).waitFor();
    const accountList = await post(preview.url, "accounts/manage", {
      provider: "antigravity",
      action: "add",
      name: "Personal",
    });
    const managed = accountList.accounts.find((a) => a.name === "Personal");
    const loginCommand = await post(preview.url, "accounts/manage", {
      provider: "antigravity",
      action: "login-command",
      id: managed.id,
    });
    assert.match(loginCommand, /AGY_CLI_FORCE_FILE_TOKEN_STORAGE=true/);
    await page.reload();
    await usage.click();
    await menu.getByRole("menuitem", { name: "Antigravity usage" }).hover();
    await page.getByRole("menuitem", { name: "Personal", exact: true }).click();
    const login = await post(preview.url, "agent/browser-sign-in", {
      provider: agent.id,
      authMethod: "test",
    });
    assert.ok(login.ok);
    assert.ok(
      (
        await post(preview.url, "usage/read", {
          provider: "antigravity",
          action: "refresh",
        })
      ).windows.some((w) => w.usedPercent === 20),
    );
    await fs.rm(path.join(dir, "turn-options.json"));
    await page.goto(route);
    await composer.fill("Continue the original conversation");
    await composer.press("Enter");
    await page
      .getByRole("region", { name: "Approval request" })
      .getByRole("button", { name: /^Allow(?:\s|$)/ })
      .click();
    assert.equal(
      JSON.parse(await fs.readFile(path.join(dir, "turn-options.json"), "utf8"))
        .environment,
      "demo",
    );
    await usage.click();
    await menu.getByRole("menuitem", { name: "Antigravity usage" }).hover();
    await page
      .locator('[data-slot="dropdown-menu-sub-content"]')
      .getByRole("menuitem", { name: "System default" })
      .click();
    const original = await post(preview.url, "usage/read", {
      provider: "antigravity",
      action: "refresh",
    });
    assert.equal(original.account, "");
    assert.equal(original.windows[0].usedPercent, 67);
    await usage.click();
    await agyRow.hover();
    await panel.getByRole("menuitem", {name: "Disable usage"}).click();
    await agySegment.waitFor({state: "detached"});
    await page.reload();
    await usage.getByText("72%", {exact: true}).waitFor();
    assert.equal(await agySegment.count(), 0);
    assert.ok((await post(preview.url, "settings/get")).hiddenStatusSegments.includes("antigravity"));

    await post(preview.url, "settings/set", { patch: { uiLanguage: "ru" } });
    await openWorkspaceChat(page, preview.url, workspace, {
      title: "Antigravity", provider: agent.id, model: "large",
    });
    await page.reload();
    const localizedModel = page.getByRole("button", { name: "Модель", exact: true });
    await localizedModel.click();
    await page.getByRole("radio", { name: "Средняя", exact: true }).click();
    await localizedModel.click();
    await page.getByPlaceholder("Найти модель…").waitFor();
    await page.getByRole("radio", { name: "Средняя", exact: true, checked: true }).waitFor();
    await page.screenshot({ path: path.join(shots, "model-picker-ru.png"), animations: "disabled" });
    await page.keyboard.press("Escape");
    const localizedComposer = page.locator("[data-native-chat-prompt-editor]:visible");
    await localizedComposer.fill("Hit the quota");
    await localizedComposer.press("Enter");
    const limitTitle = page.getByText("Antigravity достиг лимита", { exact: true });
    await limitTitle.waitFor();
    await page.getByText(/^Авто в \d{1,2}:\d{2}$/).waitFor();
    assert.equal(await page.locator("[data-native-chat-message-author='agent']:visible", { hasText: "Individual quota reached" }).count(), 0);
    await page.getByRole("button", { name: "Действия при достижении лимита", exact: true }).click();
    for (const item of ["Передать агенту", "Показать подробности", "Копировать ошибку", "Настройки автопродолжения…"])
      await page.getByRole("menuitem", { name: item, exact: true }).waitFor();
    await page.screenshot({ path: path.join(shots, "usage-limit-menu-ru.png"), animations: "disabled" });
    await page.getByRole("menuitem", { name: "Передать агенту", exact: true }).click();
    const handoff = page.getByRole("dialog", { name: "Передать другому агенту" });
    await handoff.getByText("От Antigravity · Antigravity · оригинал не меняется", { exact: true }).waitFor();
    await handoff.getByRole("button", { name: "Агент", exact: true }).getByText(/\(Чат\)/).waitFor();
    await handoff.getByRole("combobox", { name: "Контекст" }).getByText("Последнее состояние (рекомендуется)").waitFor();
    await handoff.getByRole("combobox", { name: "Контекст" }).click();
    await page.getByRole("option", { name: "Полная расшифровка" }).click();
    await handoff.getByText("Медленнее и расходует больше лимита тарифа или кредитов API.").waitFor();
    await handoff.getByRole("button", { name: "Начать сеанс", exact: true }).waitFor();
    await page.screenshot({ path: path.join(shots, "handoff-ru.png"), animations: "disabled" });
    await handoff.getByRole("button", { name: "Отмена", exact: true }).click();
    await handoff.waitFor({ state: "detached" });
    await page.getByRole("button", { name: "Действия при достижении лимита", exact: true }).click();
    await page.getByRole("menuitem", { name: "Показать подробности", exact: true }).click();
    await page.getByText(/Individual quota reached\. .*Resets in 2h45m28s\./).waitFor();
    await page.screenshot({ path: path.join(shots, "usage-limit-details-ru.png"), animations: "disabled" });

    console.log(
      "Antigravity discovery, authentication, chat, approval, quotas and refresh animation passed",
    );
  } finally {
    await browser?.close();
    await preview?.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
