const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const playwright = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { post } = require("./lib/workspace-smoke.cjs");

async function smoke() {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "soviff-teams-home-"));
  const preview = await startTempPreview("soviff-teams-", {
    ...process.env,
    HOME: home,
    CODEX_HOME: path.join(home, ".codex"),
    CLAUDE_CONFIG_DIR: path.join(home, ".claude"),
  });
  const { dir, url } = preview;
  const repo = path.join(dir, "Atlas");
  const binary = path.join(dir, "fakeagent");
  let page, browser;
  const shot = async (name) => {
    const root = process.env.REVIEW_SCREENSHOTS;
    if (!root || !page) return;
    await fs.mkdir(root, { recursive: true });
    await page.screenshot({
      path: path.join(root, name + ".png"),
      animations: "disabled",
    });
  };
  try {
    for (const cmd of ["soviff", "fakeagent"])
      execFileSync("go", ["build", "-o", path.join(dir, cmd), "./cmd/" + cmd], {
        cwd: "apps/desktop",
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
    async function fixture(id, name, steps) {
      const scenario = path.join(dir, id + ".jsonl");
      await fs.writeFile(
        scenario,
        steps.map((s) => JSON.stringify(s)).join("\n"),
      );
      providers.push({
        id,
        name,
        kind: "fake",
        binary,
        scenario,
        model: "fake-pro",
      });
    }
    const finish = (text, kind = "succeeded") => ({
      op: "team_result",
      text,
      kind,
    });
    const agy = path.join(home, "agy");
    await fs.writeFile(path.join(home, "fixture-account"), "test");
    await fs.writeFile(
      agy,
      `#!${process.execPath}
if (!process.argv.includes("acp")) process.exit(1);
process.env.FIXTURE_AGY = "1";
process.env.FIXTURE_TEAMS = "1";
process.argv[2] = ${JSON.stringify(home)};
require(${JSON.stringify(path.resolve("tests/lib/acp-fixture.cjs"))});
`,
      { mode: 0o700 },
    );
    providers.push({
      id: "antigravity",
      name: "Antigravity",
      kind: "acp",
      binary: agy,
      args: ["acp"],
      model: "large",
    });
    await fixture("coder", "Codex", [
      { op: "sleep", ms: 1600 },
      { op: "text_delta", text: "Implementation ready." },
      finish("Markdown works"),
    ]);
    const codex = path.join(home, "codex");
    await fs.copyFile(binary, codex);
    const worker = providers.at(-1);
    Object.assign(worker, {
      kind: "codex",
      binary: codex,
      model: "gpt-6.3-astra",
      env: {
        SOVIFF_FAKE_SCENARIO: worker.scenario,
        SOVIFF_FAKE_MODEL: "gpt-6.3-astra",
      },
    });
    await fixture("auditor", "Claude", [
      { op: "text_delta", text: "Order verified." },
      finish("Verified export", "approved"),
    ]);
    await post(url, "agent/configure", { agent: { providers } });
    const team = {
      id: "dev",
      name: "Development".padEnd(80, "W"),
      version: 0,
      coordinator: { provider: "antigravity", model: "large", effort: "high" },
      implementation: {
        provider: "coder",
        model: "gpt-6.3-astra",
        effort: "low",
      },
      review: { provider: "auditor", model: "fake-pro" },
      maxParallel: 1,
      separateWorktrees: false,
    };
    await post(url, "settings/set", {
      patch: {
        uiLanguage: "en",
        provider: "coder",
        automaticAgent: false,
        themeMode: "system",
        onboarding: { done: true },
        orchestrationEnabled: true,
        maximumParallelWorkers: 2,
        teams: [team],
        teamsVersion: 0,
        defaultTeamId: "dev",
        retry: false,
      },
    });
    const project = await post(url, "project/add", { path: repo });
    const [main] = await post(url, "workspaces/list", {
      projectId: project.id,
    });
    browser =
      await playwright[process.env.REVIEW_BROWSER || "chromium"].launch();
    page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
      locale: "en-US",
      reducedMotion: "reduce",
      colorScheme: "light",
    });
    const errors = [],
      creates = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (r) => {
      if (r.url().endsWith("/api/chat/create")) creates.push(r.postDataJSON());
    });
    page.setDefaultTimeout(10000);
    const button = (name) =>
      page.getByRole("button", { name, exact: true }).first();
    await page.goto(url + "/#/welcome?ws=" + main.id);
    const input = page
      .locator("[data-native-chat-prompt-editor][contenteditable=true]:not([data-parked] *, .chat-layer[inert] *):visible")
      .first();
    await input.waitFor();
    const modelControl = page.locator('[data-composer-control="model"]');
    const permission = page
      .getByRole("button", { name: /^Permissions:/ })
      .first();
    const teamButton = button("Choose a team");
    const verifyFullName = async () => {
      const label = page
        .getByRole("menu")
        .getByText(team.name, { exact: true });
      await label.waitFor();
      assert.ok(
        await label.evaluate(
          (el) =>
            el.scrollWidth <= el.clientWidth &&
            el.scrollHeight <= el.clientHeight,
        ),
      );
    };
    await modelControl.waitFor();
    assert.equal(await permission.innerText(), "");
    assert.equal(await permission.locator("svg").count(), 1);
    await permission.hover();
    await page
      .getByRole("tooltip")
      .filter({ hasText: "Full access" })
      .waitFor();
    await input.fill("Export Markdown from this project.");
    await teamButton.click();
    await verifyFullName();
    await shot("01-picker");
    await page
      .getByRole("menuitem")
      .filter({ hasText: "Development" })
      .first()
      .click();
    assert.match(await input.textContent(), /Export Markdown/);
    await page.reload();
    await input.waitFor();
    await teamButton.filter({ hasText: team.name }).waitFor();
    assert.equal(await modelControl.count(), 0);
    assert.match(await input.textContent(), /Export Markdown/);
    await teamButton.hover();
    await page.getByRole("tooltip").filter({ hasText: team.name }).waitFor();
    await page.setViewportSize({ width: 640, height: 700 });
    await page.waitForFunction(() => {
      const bar = document.querySelector(
        "[data-composer-field] [data-compact]",
      );
      return (
        bar && bar.clientWidth < 440 && bar.scrollWidth <= bar.clientWidth + 1
      );
    });
    await teamButton.click();
    await verifyFullName();
    await page.getByRole("menuitem", { name: "Use one agent" }).click();
    await modelControl.waitFor();
    await button("Model").click();
    await page.locator(".session-model-picker").waitFor();
    await page.keyboard.press("Escape");
    await page.locator(".session-model-picker").waitFor({ state: "hidden" });
    assert.match(await input.textContent(), /Export Markdown/);
    await page.setViewportSize({ width: 1440, height: 900 });
    await teamButton.click();
    await page.getByRole("menuitem").filter({ hasText: team.name }).click();
    await input.fill("/model");
    await input.press("Enter");
    await page.getByText("Team members", { exact: true }).waitFor();
    await verifyFullName();
    await page.keyboard.press("Escape");
    await input.fill("Export Markdown from this project.");
    await teamButton.click();
    await page.getByText("Team members", { exact: true }).waitFor();
    await shot("02-members");
    await page.keyboard.press("Escape");
    await shot("02-draft");
    const sending = page.waitForResponse("**/api/thread/send");
    await button("Send").click();
    const res = await sending;
    assert.equal(res.status(), 200, await res.text());
    const { thread } = await res.json();
    assert.equal(thread.workspaceId, main.id);
    assert.equal(thread.provider, "antigravity");
    assert.equal(thread.team?.name, team.name);
    assert.equal(thread.teamRole, "coordinator");
    assert.equal(creates.length, 0);
    const dock = page.locator("[data-team-workers]").first();
    await dock.waitFor();
    await shot("03-running");
    const scroll = dock.locator(".team-worker-scroll");
    await scroll.waitFor();
    assert.equal(
      await scroll.evaluate((el) => getComputedStyle(el).overscrollBehaviorY),
      "none",
    );
    const list = () =>
      post(url, "orchestration/workers", { threadId: thread.id });
    let workers = [];
    for (let i = 0; i < 120; i++) {
      workers = await list();
      if (workers.some((w) => w.verdict === "approved")) break;
      await page.waitForTimeout(150);
    }
    assert.deepEqual(
      workers.map((w) => [w.role, w.agent, w.model, w.status]),
      [
        ["implementation", "coder", "gpt-6.3-astra", "succeeded"],
        ["review", "auditor", "fake-pro", "succeeded"],
      ],
      JSON.stringify(workers).slice(0, 2000),
    );
    assert.equal(workers[0].confirmedModel, "gpt-6.3-astra");
    assert.equal(workers[1].verdict, "approved");
    await dock.getByText("Review passed 1/1").waitFor();
    await page
      .getByText("Received team report.", { exact: true })
      .first()
      .waitFor();
    assert.equal(
      await page.getByText("Received team report.", { exact: true }).count(),
      1,
    );
    assert.doesNotMatch(
      await page.locator("body").innerText(),
      /SOVIFF_RESULT|Team results ready|Verified export/,
    );
    const completed = await post(url, "thread/get", { id: thread.id });
    assert.equal(completed.turns.length, 2);
    assert.doesNotMatch(
      JSON.stringify(completed.items),
      /Verified export|Markdown works/,
    );
    assert.equal(
      await dock
        .locator("[aria-expanded]")
        .first()
        .getAttribute("aria-expanded"),
      "false",
    );
    await shot("04-approved");
    await page.evaluate(() => {
      window.dialogHeights = [];
      new MutationObserver(() => {
        const el = document.querySelector("[data-slot=dialog-content]");
        if (el) window.dialogHeights.push(el.offsetHeight);
      }).observe(document.body, { childList: true, subtree: true });
    });
    await page.route("**/api/orchestration/team-stats", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      await route.continue().catch(() => undefined);
    });
    await dock.getByRole("button", { name: "Run statistics" }).click();
    const metrics = page
      .getByRole("dialog")
      .filter({ hasText: "Run statistics" });
    await metrics.getByText("Combined queue time").waitFor();
    const heights = await page.evaluate(() => window.dialogHeights);
    assert.equal(new Set(heights).size, 1, "Statistics dialog resized: " + heights);
    await page.unroute("**/api/orchestration/team-stats");
    const stats = await post(url, "orchestration/team-stats", {
      threadId: thread.id,
    });
    assert.equal(stats.peak, 1);
    assert.ok(stats.busyMs > 0 && stats.elapsedMs >= stats.busyMs);
    assert.deepEqual(
      stats.steps.map((step) => step.role),
      ["coordinator", "implementation", "review"],
    );
    await shot("04-stats");
    await metrics.getByRole("button", { name: "Close", exact: true }).click();
    await metrics.waitFor({ state: "detached" });
    await dock.getByRole("button", { name: "Review results" }).click();
    const results = page
      .getByRole("dialog")
      .filter({ hasText: "Review results" });
    await results.getByText(/Verified export/).waitFor();
    await results.getByRole("button", { name: "Open review" }).waitFor();
    await shot("04-review");
    await results.getByRole("button", { name: "Open review" }).click();
    const breadcrumb = page.locator(".worker-breadcrumb").first();
    await breadcrumb.waitFor();
    await page
      .locator('[data-native-chat-message-author="agent"]')
      .filter({ hasText: "Verified export" })
      .first()
      .waitFor();
    assert.doesNotMatch(
      await page.locator("body").innerText(),
      /SOVIFF_RESULT/,
    );
    assert.ok((await breadcrumb.boundingBox()).height < 42);
    assert.equal(await modelControl.count(), 0);
    const teamControls = page.locator(
      '[data-composer-control="teams"]:visible',
    );
    assert.equal(await teamControls.count(), 2);
    for (const control of await teamControls.all()) {
      assert.ok(
        await control.evaluate((el) => {
          const bar = el.closest("[data-compact]");
          return bar && bar.scrollWidth <= bar.clientWidth + 1;
        }),
      );
    }
    await shot("04-review-chat");
    const split = page.locator(".workspace-split").first();
    const columns = await split.evaluate((el) => el.style.gridTemplateColumns);
    await post(url, "settings/set", { patch: { uiLanguage: "ru" } });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.reload();
    await breadcrumb.waitFor();
    await dock.waitFor();
    const workersToggle = dock.locator("[aria-expanded]").first();
    if ((await workersToggle.getAttribute("aria-expanded")) === "false")
      await workersToggle.click();
    for (const width of [155, 205, 265, 320, 400]) {
      await split.evaluate((el, width) => {
        el.style.gridTemplateColumns = width + "px 1px " + width + "px";
      }, width);
      const fold = page
        .getByRole("button", {
          name: "Показать сообщение целиком",
          exact: true,
        })
        .last();
      await fold.waitFor();
      await page.waitForFunction((width) => {
        const bars = [
          ...document.querySelectorAll(".workspace-tab-bar"),
        ].filter((el) => el.clientWidth);
        return (
          bars.length === 2 &&
          bars.every(
            (el) =>
              el.clientWidth === width &&
              el.hasAttribute("data-narrow") ===
                width - (el.hasAttribute("data-lead") ? 92 : 0) < 280,
          )
        );
      }, width);
      const clipped = await split.evaluate((el) => {
        const issues = [];
        for (const node of el.querySelectorAll(
          ".workspace-tab-bar, .workspace-tab-strip, .team-worker-box, .team-worker-header, .team-worker-row, .native-chat-row-actions, .worker-breadcrumb, .native-chat-fold-toggle",
        )) {
          if (node.clientWidth && node.scrollWidth > node.clientWidth + 1)
            issues.push(node.className);
        }
        for (const button of el.querySelectorAll(
          ".team-worker-header button, .native-chat-fold-toggle, .tab-close",
        )) {
          const parent = button.closest(
            "[data-native-chat-user-message], .workspace-tab-strip, .team-worker-header",
          );
          const rect = button.getBoundingClientRect();
          const bounds = parent.getBoundingClientRect();
          if (
            rect.width &&
            (rect.left < bounds.left - 1 ||
              rect.right > bounds.right + 1 ||
              button.scrollWidth > button.clientWidth + 1)
          )
            issues.push(button.getAttribute("aria-label") || button.innerText);
        }
        return issues;
      });
      assert.deepEqual(
        clipped,
        [],
        "Clipped at " + width + ": " + clipped.join(", "),
      );
      if (width === 205) {
        await shot("04-narrow-dark");
        await fold.click();
        await page
          .getByRole("button", { name: "Свернуть", exact: true })
          .and(page.locator(".native-chat-fold-toggle"))
          .last()
          .click();
        await fold.waitFor();
        await page.emulateMedia({ colorScheme: "light" });
        await shot("04-narrow-light");
      }
    }
    await split.evaluate((el, value) => {
      el.style.gridTemplateColumns = value;
    }, columns);
    await post(url, "settings/set", { patch: { uiLanguage: "en" } });
    await page.reload();
    await breadcrumb.waitFor();
    await breadcrumb.getByRole("button", { name: "Coordinator" }).click();
    await dock.getByText("Review passed 1/1").waitFor();
    if (await results.isVisible()) await page.keyboard.press("Escape");
    await dock.locator("[aria-expanded]").first().click();
    await dock
      .getByRole("button", { name: "Worker details", exact: true })
      .first()
      .click();
    const dialog = page
      .getByRole("dialog")
      .filter({ hasText: "Export Markdown" })
      .first();
    await dialog.waitFor();
    assert.match(await dialog.innerText(), /gpt-6.3-astra/);
    await shot("05-details");
    await page.keyboard.press("Escape");
    await page.reload();
    await dock.getByText("Review passed 1/1").waitFor();
    const reviewScenario = path.join(dir, "auditor.jsonl");
    const finding =
      "**Verdict: changes_requested.** The export order is not covered.\n\n### Finding\n\n**P2. `export.ts`** loses the order:\n\n- `first` and `second` can swap\n- Add an ordering test\n\n" +
      "Check the complete export before approval. ".repeat(30);
    const verifyReport = async (scope) => {
      const report = scope.locator(".worker-report").filter({ hasText: "Verdict: changes_requested." }).last();
      await report.waitFor();
      assert.equal(await report.locator("strong").first().innerText(), "Verdict: changes_requested.");
      assert.equal(await report.locator("h3").innerText(), "Finding");
      assert.equal(await report.locator("li").count(), 2);
      assert.equal(await report.locator("li code").first().innerText(), "first");
      assert.doesNotMatch(await report.innerText(), /\*\*|###|`/);
      const scroll = await report.evaluate((el) => {
        const body = el.closest("[data-slot=dialog-body]");
        const scroller = body ?? el;
        const nested = body
          ? [...body.querySelectorAll("*")].filter(
              (node) => /auto|scroll/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight + 1,
            ).length
          : 0;
        scroller.scrollTo(0, scroller.scrollHeight);
        const result = {
          nested,
          moved: scroller.scrollTop > 0 || scroller.scrollHeight <= scroller.clientHeight,
          fits: scroller.scrollWidth <= scroller.clientWidth,
          gutter: parseFloat(getComputedStyle(scroller).paddingRight),
        };
        scroller.scrollTo(0, 0);
        return result;
      });
      assert.ok(scroll.moved && scroll.fits && !scroll.nested && scroll.gutter >= 11, JSON.stringify(scroll));
    };
    await fs.writeFile(
      reviewScenario,
      [finish(finding, "changes_requested"), {op:"turn_separator"}, finish("Verified order", "approved")].map(step=>JSON.stringify(step)).join("\n")+"\n",
    );
    await input.waitFor();
    await input.fill("Export one more conversation.");
    const second = page.waitForResponse("**/api/thread/send");
    await button("Send").click();
    assert.equal((await second).status(), 200);
    await dock
      .getByRole("button", { name: "Send back for fixes" })
      .waitFor({ timeout: 20000 });
    const initialReview = await list();
    assert.equal(initialReview.length, 2);
    assert.notEqual(initialReview[0].runId, workers[0].runId);
    assert.equal(
      (await post(url, "thread/get", { id: thread.id })).turns.length,
      3,
    );
    const issueCard = dock.locator("[data-team-issue]");
    await verifyReport(issueCard);
    await shot("05b-changes");
    await issueCard.getByRole("button", { name: "Worker details" }).click();
    const reportDialog = page.getByRole("dialog").filter({ hasText: "Worker report" });
    await verifyReport(reportDialog);
    await reportDialog.getByText("Claude", { exact: true }).waitFor();
    await shot("05b-details");
    await reportDialog.getByRole("button", { name: "Close", exact: true }).click();
    await reportDialog.waitFor({ state: "detached" });
    await dock.getByRole("button", { name: "Review results" }).click();
    await verifyReport(results);
    await shot("05b-results");
    await results.getByRole("button", { name: "Close", exact: true }).click();
    await results.waitFor({ state: "detached" });
    await post(url, "settings/set", { patch: { uiLanguage: "ru" } });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.reload();
    await verifyReport(issueCard);
    await issueCard.getByText(/^Ревью · /).waitFor();
    const edges = await issueCard.evaluate((el) => {
      const chat = el.closest("[data-chat-thread]");
      const card = el.getBoundingClientRect();
      const field = chat.querySelector(".native-chat-composer-card").getBoundingClientRect();
      return [card.left - field.left, card.right - field.right];
    });
    assert.ok(edges.every((gap) => Math.abs(gap) <= 1), "Team dock is not aligned: " + edges);
    await shot("05b-changes-ru-dark");
    await issueCard.getByRole("button", { name: "Сведения об исполнителе" }).click();
    const ruDialog = page.getByRole("dialog").filter({ hasText: "Отчёт исполнителя" });
    await ruDialog.getByText(/Ревьюер не изменяет файлы/).waitFor();
    assert.equal(await ruDialog.getByText(/Review this task in its/).isVisible(), false);
    await shot("05b-details-ru-dark");
    await ruDialog.getByRole("button", { name: "Закрыть", exact: true }).click();
    await ruDialog.waitFor({ state: "detached" });
    const issueToggle = issueCard.locator("button[aria-expanded]");
    await issueToggle.click();
    assert.equal(await issueCard.locator(".worker-report").count(), 0);
    await issueToggle.click();
    await post(url, "settings/set", { patch: { uiLanguage: "en" } });
    await page.emulateMedia({ colorScheme: "light" });
    await page.reload();
    await verifyReport(issueCard);
    await fs.writeFile(
      reviewScenario,
      JSON.stringify(finish("Verified order", "approved")) + "\n",
    );
    const attention = page.locator('.ws-sidebar [role=img][aria-label="Needs attention"]:visible').first();
    await attention.waitFor();
    await dock.getByRole("button", { name: "Send back for fixes" }).click();
    await attention.waitFor({ state: "detached" });
    await dock.getByText("Review passed 1/1").waitFor({ timeout: 20000 });
    const rechecked = await list();
    assert.equal(rechecked.length, 4);
    assert.equal(rechecked[0].threadId, rechecked[2].threadId);
    assert.equal(rechecked[1].superseded, true);
    assert.equal(rechecked[1].threadId, rechecked[3].threadId);
    assert.equal(rechecked[3].verdict, "approved");
    await page
      .getByText("Received team report.", { exact: true })
      .nth(1)
      .waitFor();
    assert.equal(
      (await post(url, "thread/get", { id: thread.id })).turns.length,
      4,
    );
    await shot("05c-rechecked");
    await page.emulateMedia({ colorScheme: "dark" });
    await page.setViewportSize({ width: 1060, height: 740 });
    await shot("06-restored-dark");
    await page.goto(url + "/#screen=settings&sec=orchestration");
    await page.getByRole("radio", { name: "Teams", exact: true }).click();
    const item = page
      .locator(".team-item-content")
      .filter({ hasText: "Development" });
    await item.waitFor();
    await shot("07-settings");
    await item.click();
    await page.locator(".team-name-field input").first().waitFor();
    assert.equal(
      await page.locator(".team-name-field input").first().inputValue(),
      team.name,
    );
    await shot("08-edit");
    const editor = page.locator(".team-editor");
    const name = editor.locator(".team-name-field input");
    await editor.getByText("After each task", { exact: true }).click();
    await page.getByRole("option", { name: "At the end", exact: true }).click();
    await editor
      .getByText(
        "One integrated review after all stages. Fixes are reviewed again.",
      )
      .waitFor();
    await shot("08-final-review");
    await name.fill("Export crew");
    await editor.getByRole("button", { name: "Increase Maximum parallel workers", exact: true }).click();
    await editor
      .getByRole("switch", { name: "Separate worktrees", exact: true })
      .click();
    await editor
      .getByRole("button", { name: "Save changes", exact: true })
      .click();
    const saved = page.locator(".team-item").filter({ hasText: "Export crew" });
    await saved.waitFor();
    let cfg = await post(url, "settings/get");
    assert.equal(cfg.teams[0].name, "Export crew");
    assert.equal(cfg.teams[0].maxParallel, 2);
    assert.equal(cfg.teams[0].separateWorktrees, true);
    assert.ok(!cfg.teams[0].finalReview);
    assert.equal(
      (await post(url, "thread/get", { id: thread.id })).thread.team.name,
      team.name,
    );
    await saved.getByRole("button", { name: "Team actions" }).click();
    await page.getByRole("menuitem", { name: "Duplicate team" }).click();
    await name.fill("Development");
    await editor.getByRole("switch", { name: "Require review" }).click();
    await editor.getByRole("switch", { name: "Read-only research" }).click();
    assert.equal(
      await editor.getByRole("switch", { name: "Separate worktrees" }).count(),
      0,
    );
    await shot("08-research");
    await editor
      .getByRole("button", { name: "Create team", exact: true })
      .click();
    const duplicate = page
      .locator(".team-item")
      .filter({ hasText: "Development" });
    await duplicate.waitFor();
    const copy = (await post(url, "settings/get")).teams.find(
      (t) => t.name === "Development",
    );
    assert.ok(copy.readOnly && !copy.separateWorktrees);
    await fs.writeFile(
      worker.scenario,
      [
        { op: "echo_meta" },
        { op: "sleep", ms: 2200 },
        finish("Local audit complete"),
      ]
        .map((s) => JSON.stringify(s))
        .join("\n"),
    );
    const research = await post(url, "thread/send", {
      repo,
      workspaceId: main.id,
      teamId: copy.id,
      teamVersion: copy.version,
      prompt: "Compare both guides.",
      settings: { mode: "full-access" },
    });
    const owner = research.thread.id;
    let parallel = false;
    let readers = [];
    for (let i = 0; i < 180; i++) {
      readers = await post(url, "orchestration/workers", { threadId: owner });
      if (readers.length === 2 && readers.every((w) => w.status === "running"))
        parallel = true;
      if (
        readers.length === 2 &&
        readers.every((w) => w.status === "succeeded")
      )
        break;
      await page.waitForTimeout(100);
    }
    assert.ok(parallel, JSON.stringify(readers).slice(0, 1200));
    assert.deepEqual(
      readers.map((w) => [w.workspaceId, w.status]),
      [
        [main.id, "succeeded"],
        [main.id, "succeeded"],
      ],
    );
    for (const reader of readers) {
      const workerChat = await post(url, "thread/get", { id: reader.threadId });
      assert.match(JSON.stringify(workerChat.items), /mode=never\/readOnly/);
    }
    for (let i = 0; i < 50; i++) {
      const state = await post(url, "thread/get", { id: owner });
      if (state.turns.length === 2 && state.turns[1].status === "completed")
        break;
      await page.waitForTimeout(100);
    }
    const researchState = await post(url, "thread/get", { id: owner });
    assert.equal(researchState.turns.length, 2);
    assert.equal(researchState.turns[1].status, "completed");
    await duplicate.getByRole("button", { name: "Team actions" }).click();
    await page.getByRole("menuitem", { name: "Delete team" }).click();
    await shot("09-delete");
    await page
      .getByRole("button", { name: "Delete team", exact: true })
      .last()
      .click();
    await duplicate.waitFor({ state: "detached" });
    cfg = await post(url, "settings/get");
    assert.equal(cfg.teams.length, 1);
    await button("Create team").click();
    await name.fill("Quick");
    await editor.locator("[data-role=implementation] button").nth(1).click();
    await page
      .getByRole("option")
      .filter({ hasText: "Fake Mini" })
      .first()
      .click();
    await editor
      .getByRole("button", { name: "Create team", exact: true })
      .click();
    await page
      .locator(".team-item-content")
      .filter({ hasText: "Quick" })
      .waitFor();
    cfg = await post(url, "settings/get");
    assert.equal(cfg.teams[1].implementation.model, "fake-mini");
    await post(url, "settings/set", { patch: { uiLanguage: "ru" } });
    await page.reload();
    await page.locator(".team-item-content").first().waitFor();
    await page.setViewportSize({ width: 1440, height: 900 });
    await shot("10-settings-ru");
    await saved.locator(".team-item-content").click();
    await name.waitFor();
    await page.emulateMedia({ colorScheme: "light" });
    await page.waitForFunction(
      () => !document.documentElement.classList.contains("dark"),
    );
    await shot("11-edit-ru");
    await editor.locator("[data-role=implementation] button").nth(1).click();
    await page.getByRole("listbox").first().waitFor();
    await shot("12-models-ru");

    const flowTeam = {
      ...team,
      id: "flow",
      name: "Integrated",
      maxParallel: 2,
      finalReview: true,
      adaptiveEffort: true,
      implementation: { ...team.implementation, effort: "high" },
    };
    cfg = await post(url, "settings/get");
    await post(url, "settings/set", {
      patch: {
        teams: [...cfg.teams, flowTeam],
        teamsVersion: cfg.teamsVersion,
      },
    });
    const savedFlow = (await post(url, "settings/get")).teams.find(
      (t) => t.id === flowTeam.id,
    );
    await fs.writeFile(
      worker.scenario,
      [
        { op: "sleep", ms: 1200 },
        { op: "usage", input: 4000, output_tokens: 300, cached: 1000 },
        finish("Implementation and checks verified"),
      ]
        .map((step) => JSON.stringify(step))
        .join("\n"),
    );
    await fs.writeFile(
      reviewScenario,
      JSON.stringify(finish("Full review complete", "approved")) + "\n",
    );
    const flow = await post(url, "thread/send", {
      repo,
      workspaceId: main.id,
      teamId: savedFlow.id,
      teamVersion: savedFlow.version,
      prompt: "Test integrated team flow.",
      settings: { mode: "ask" },
    });
    const flowId = flow.thread.id;
    await page.goto(
      url + "/#screen=workspaces&ws=" + main.id + "&tab=chat:" + flowId,
    );
    let work = [];
    for (let i = 0; i < 130; i++) {
      work = await post(url, "orchestration/workers", { threadId: flowId });
      if (work.some((w) => w.verdict === "approved")) break;
      await page.waitForTimeout(100);
    }
    const writes = work.filter((w) => w.role === "implementation");
    assert.equal(writes.length, 2, JSON.stringify(work).slice(0, 1200));
    assert.equal(writes[0].threadId, writes[1].threadId);
    assert.deepEqual(
      writes.map((w) => w.effort),
      ["high", "max"],
    );
    assert.equal(work.filter((w) => w.role === "research").length, 1);
    assert.equal(work.filter((w) => w.role === "review").length, 1);
    assert.equal(work.at(-1).verdict, "approved");
    const summary = await post(url, "orchestration/team-stats", {
      threadId: flowId,
    });
    assert.equal(summary.peak, 2);
    assert.ok(summary.average > 1 && summary.queueMs > 0);
    assert.equal(summary.checks, "Run the integrated checks");
    console.log("Integrated run", JSON.stringify(summary));
    for (let i = 0; i < 100; i++) {
      const { turns } = await post(url, "thread/get", { id: flowId });
      if (turns.length > 1 && turns.every((turn) => turn.checkpointAfter)) break;
      await page.waitForTimeout(100);
    }
    await page.locator('[data-chat-thread="' + flowId + '"] [data-native-chat-turn-activity]').waitFor({ state: "detached" });
    const flowPanel = page.locator(
      '[data-chat-thread="' + flowId + '"] [data-team-workers]',
    );
    await flowPanel.getByRole("button", { name: "Статистика запуска" }).click();
    await page
      .getByText("Run the integrated checks", { exact: true })
      .waitFor();
    await page.setViewportSize({ width: 1440, height: 560 });
    const body = page.locator("[data-slot=dialog-body]");
    assert.ok(
      await body.evaluate((el) => {
        el.scrollTo(0, el.scrollHeight);
        return el.scrollTop > 0 && parseFloat(getComputedStyle(el).paddingRight) >= 11;
      }),
    );
    await page.getByRole("dialog").getByRole("button", { name: "Закрыть", exact: true }).waitFor();
    await shot("13-flow-stats-ru");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.keyboard.press("Escape");
    await flowPanel.getByRole("button", { name: "Результаты ревью" }).click();
    await page.getByText("Итоговое ревью", { exact: true }).last().waitFor();
    await shot("14-flow-review-ru");
    await page.keyboard.press("Escape");
    const flowToggle = flowPanel.locator("button[aria-expanded]").first();
    if ((await flowToggle.getAttribute("aria-expanded")) !== "true")
      await flowToggle.click();
    const flowScroll = flowPanel.locator(".team-worker-scroll");
    await flowScroll.evaluate((el) => {
      el.style.maxHeight = "82px";
    });
    await flowScroll.hover();
    await page.mouse.wheel(0, 480);
    await page.waitForFunction((id) => {
      const el = document.querySelector(
        '[data-chat-thread="' + id + '"] .team-worker-scroll',
      );
      return el && el.scrollTop > 0;
    }, flowId);
    await page.mouse.wheel(0, -480);
    await page.waitForFunction((id) => {
      const el = document.querySelector(
        '[data-chat-thread="' + id + '"] .team-worker-scroll',
      );
      return el && el.scrollTop === 0;
    }, flowId);
    assert.equal(
      await flowScroll.evaluate(
        (el) => getComputedStyle(el).overscrollBehaviorY,
      ),
      "none",
    );
    await page.emulateMedia({ colorScheme: "dark" });
    await shot("15-team-scroll-ru");
    assert.deepEqual(errors, []);
    console.log("Teams smoke passed", process.env.REVIEW_BROWSER);
  } catch (error) {
    if (page) {
      await shot("failure");
      console.error((await page.locator("body").innerText()).slice(-1800));
    }
    throw error;
  } finally {
    await browser?.close();
    await preview.close();
    await fs.rm(home, { recursive: true, force: true });
  }
}
smoke().catch((e) => {
  console.error(e);
  process.exit(1);
});
