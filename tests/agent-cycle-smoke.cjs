const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawn } = require("node:child_process");
const { once } = require("node:events");
const { buildFixture } = require("./lib/temp-preview.cjs");

function playwrightModule() {
  if (process.env.PLAYWRIGHT_MODULE) return process.env.PLAYWRIGHT_MODULE;
  try {
    return require.resolve("playwright");
  } catch (error) {
    if (error.code !== "MODULE_NOT_FOUND") throw error;
    return path.join(os.homedir(), "GolandProjects/kurlo/node_modules/playwright");
  }
}
const { chromium, webkit } = require(playwrightModule());
const root = path.resolve(__dirname, "..");
const desktop = path.join(root, "apps/desktop");
const out = process.env.REVIEW_SCREENSHOTS || path.join(root, "reports/ui/agent-cycle/soviff");

async function start(dir) {
  const binary = path.join(dir, "preview");
  const frontend = path.join(desktop, "frontend");
  const assets = process.env.SOVIFF_SMOKE_ASSETS || path.join(dir, "dist");
  if (!process.env.SOVIFF_SMOKE_ASSETS)
    execFileSync(process.execPath, [path.join(frontend, "node_modules/vite/bin/vite.js"), "build", "--outDir", assets, "--logLevel", "error"], { cwd: frontend, stdio: "inherit" });
  buildFixture("preview", binary, desktop);
  const proc = spawn(binary, ["-assets", assets, "-listen", "127.0.0.1:0", "-fixture", "agent-cycle", "-state", path.join(dir, "state")], { cwd: desktop, stdio: ["ignore", "pipe", "inherit"] });
  const closed = once(proc, "exit");
  const url = await Promise.race([
    once(proc.stdout, "data").then(([chunk]) => {
      const match = /Preview listening at (http:\/\/127\.0\.0\.1:\d+)/.exec(chunk.toString());
      if (!match) throw Error("Unexpected preview startup: " + chunk);
      return match[1];
    }),
    closed.then(([code]) => {
      throw Error("Preview exited during startup: " + code);
    }),
  ]);
  return { url, close: async () => { proc.kill("SIGTERM"); await closed; } };
}

async function post(url, method, data) {
  const r = await fetch(url + "/api/" + method, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
  if (!r.ok) throw Error(method + ": " + (await r.text()));
  return r.json();
}

(async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "soviff-agent-cycle-"));
  await fs.mkdir(path.join(dir, "state"));
  await fs.mkdir(out, { recursive: true });
  const preview = await start(dir);
  const browser = await (process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium).launch();
  const errors = [];
  try {
    await post(preview.url, "settings/set", { patch: { uiLanguage: "en", themeMode: "dark" } });
    const page = await browser.newPage({ viewport: { width: 1280, height: 820 }, colorScheme: "dark", locale: "en-US", reducedMotion: "no-preference" });
    page.setDefaultTimeout(8000);
    page.on("pageerror", (err) => errors.push(err.message));
    await page.addInitScript(() => localStorage.setItem("soviff.right.panel.harbor-main", JSON.stringify("")));
    const view = () => page.locator("[data-native-chat-root]:not([data-parked] *, .chat-layer[inert] *):visible");
    const open = async (chat) => {
      await page.goto(preview.url + "/#screen=workspaces&ws=harbor-main&tab=chat:" + chat);
      await page.waitForFunction((id) => {
        const root = [...document.querySelectorAll("[data-native-chat-root]")].find((node) => node.getBoundingClientRect().width > 0 && !node.closest("[data-parked]"));
        return root?.querySelector(`[data-native-chat-message-id^="${id}"]`);
      }, { cyc_live: "l1", cyc_think: "t1", cyc_approval: "a1", cyc_question: "q1", cyc_retry: "r1", cyc_errors: "e1", cyc_limit: "u1", cyc_done: "d1", cyc_queue: "k1", cyc_mail: "m", cyc_long: "g0", cyc_plan: "p0", cyc_quota: "qa1" }[chat.replace("-", "_")]);
      await page.evaluate(() => document.fonts.ready);
    };
    const transcript = () => view();
    const shot = async (name) => {
      await page.waitForTimeout(250);
      await transcript().screenshot({ path: path.join(out, name + ".png"), animations: "disabled", caret: "hide" });
    };

    await open("cyc-live");
    assert.equal(await view().locator("[data-native-chat-turn-status]").count(), 0);
    await view().locator("[data-native-chat-turn-activity]").getByText(/^\d+s$/).waitFor();
    await view().locator('[data-native-chat-tool-run-state="settled"]').getByText("Ran 1 command and edited 1 file", { exact: true }).waitFor();
    await view().locator('[data-native-chat-tool-run-state="live"]').getByText("Running 1 command", { exact: true }).waitFor();
    assert.equal(await view().locator("[data-native-chat-turn-activity]").count(), 1);
    assert.equal(await view().getByText(/npm test -- pagination/).count(), 1);
    await shot("1-live");
    const spinners = await page.evaluate(() => [...document.querySelectorAll('[data-agent-state="working"]')]
      .filter((node) => node.getBoundingClientRect().width > 0)
      .map((node) => {
        const ring = node.querySelector(".agent-working-spinner");
        const style = ring && getComputedStyle(ring);
        return {
          where: node.closest("[data-sidebar-chat]") ? "sidebar" : node.closest(".workspace-tab, [role=tab]") ? "tab" : "other",
          animation: style?.animationName,
          border: style?.borderTopColor === "rgba(0, 0, 0, 0)" && style?.borderRightColor !== "rgba(0, 0, 0, 0)",
        };
      }));
    const tabSpinners = spinners.filter(spinner => spinner.where === "tab");
    assert.ok(tabSpinners.length > 0, "Tab spinner missing");
    for (const spinner of tabSpinners) assert.deepEqual([spinner.animation, spinner.border], ["agent-spinner-rotate", true]);
    const spinner = page.locator('[data-sidebar-chat] .ws-dot[data-state="working"]').first();
    assert.equal(await spinner.evaluate(node => getComputedStyle(node).animationName), "agent-spinner-rotate");
    await page.screenshot({ path: path.join(out, "1-live-spinners.png"), clip: { x: 0, y: 0, width: 1280, height: 320 }, animations: "disabled" });

    await open("cyc-think");
    const thinking = view().locator("[data-native-chat-turn-activity]");
    await thinking.getByText("Thinking", { exact: true }).waitFor();
    assert.equal(await view().getByText("Reasoning", { exact: true }).count(), 0);
    await thinking.getByRole("button").click();
    await view().getByText(/An LRU keyed by the normalized query/).waitFor();
    await shot("1-thinking");

    await open("cyc-approval");
    await view().getByText("npm install --save-dev vitest").first().waitFor();
    assert.equal(await view().locator("[data-native-chat-turn-activity]").count(), 0);
    assert.equal(await view().getByRole("button", { name: "Always allow", exact: true }).count(), 0);
    assert.equal(await view().getByRole("button", { name: "Deny with feedback", exact: true }).count(), 0);
    await shot("2-approval");

    await open("cyc-question");
    await view().getByText("How many retries should the upload client make?").first().waitFor();
    await shot("2-question");

    await open("cyc-retry");
    const retry = view().locator('[data-native-chat-notice="warning"]');
    await retry.getByText(/Codex hit a temporary problem and is retrying\. Retry 2 of 5\./).waitFor();
    await retry.getByText(/stream disconnected before completion/).waitFor();
    assert.equal(await view().locator('[role="separator"][aria-label^="Retrying request"]').count(), 0);
    await view().locator("[data-native-chat-turn-activity]").getByText("Working…", { exact: true }).waitFor();
    assert.equal(await view().locator("[data-native-chat-turn-status]").count(), 0);
    assert.equal(await view().locator('[data-native-chat-message-author="agent"]').count(), 0);
    await shot("3-retry");

    await page.setViewportSize({ width: 1280, height: 1500 });
    await open("cyc-errors");
    const errorsRows = view().locator('[data-native-chat-notice="error"]');
    await errorsRows.getByText("Codex stopped while this response was in progress. You can continue in this conversation.", { exact: true }).waitFor();
    await errorsRows.getByText("Codex couldn't finish this response: Upstream closed the stream before the response finished.", { exact: true }).waitFor();
    await errorsRows.getByText("Codex couldn't use gpt-5.5. Pick another model and send again.", { exact: true }).waitFor();
    await errorsRows.getByText("Codex is not signed in.", { exact: true }).waitFor();
    await errorsRows.getByText("Codex couldn't finish this response. Open Details for more information.", { exact: true }).waitFor();
    assert.equal(await view().getByRole("button", { name: "Continue", exact: true }).count(), 1);
    assert.equal(await view().getByRole("button", { name: "Retry", exact: true }).count(), 0);
    assert.equal(await view().getByText(/^Failed after /).count(), 5);
    await view().getByRole("button", { name: "Sign in", exact: true }).waitFor();
    await shot("4-errors");

    await page.setViewportSize({ width: 1280, height: 820 });
    await open("cyc-limit");
    await view().locator("[data-native-chat-usage-card]").getByText("Claude limit hit", { exact: true }).waitFor();
    const resetAt = (await post(preview.url, "thread/get", { id: "cyc-limit" })).thread.usageLimitResetAt;
    const resetText = await page.evaluate((iso) => {
      const reset = new Date(iso);
      const time = { hour: "numeric", minute: "2-digit" };
      return reset.toDateString() === new Date().toDateString()
        ? "Back at " + reset.toLocaleTimeString("en", time)
        : "Back " + reset.toLocaleString("en", { weekday: "short", ...time });
    }, resetAt);
    await view().locator("[data-native-chat-usage-card]").getByText(resetText, { exact: true }).waitFor();
    assert.equal(await errorsRows.count(), 0);
    await view().getByText(/^Failed after /).waitFor();
    await page.screenshot({ path: path.join(out, "4-usage-limit.png"), animations: "disabled", caret: "hide", clip: await transcript().boundingBox() });

    await open("cyc-quota");
    const quotaCard = view().locator("[data-native-chat-usage-card]");
    await quotaCard.getByText("Codex is back", { exact: true }).waitFor();
    const continueCalls = [];
    const trackContinue = (request) => {
      if (/\/api\/thread\/(send|continue)$/.test(request.url())) continueCalls.push(request.url().split("/").pop() + " " + (request.postData() || ""));
    };
    page.on("request", trackContinue);
    await quotaCard.getByRole("button", { name: "Continue", exact: true }).click();
    await page.waitForResponse((response) => response.url().endsWith("/api/thread/send"));
    page.off("request", trackContinue);
    assert.equal(continueCalls.length, 1);
    assert.match(continueCalls[0], /^send .*Continue where you left off\./);
    assert.equal(await view().getByRole("alert").filter({ hasText: "Thread is not paused" }).count(), 0);

    await open("cyc-done");
    const worked = view().getByRole("button", { name: /^Worked for 2m 0s/ });
    await worked.waitFor();
    assert.equal(await worked.innerText(), "Worked for 2m 0s");
    assert.equal(await worked.locator("svg").count(), 1);
    await view().getByRole("button", { name: /^Interrupted after 7s/ }).waitFor();
    assert.equal(await view().getByText(/merged the duplicated normalization/).count(), 1);
    assert.equal(await view().getByText("Two helpers duplicate the query normalization.").count(), 0);
    const diff = view().locator("[data-native-chat-turn-diff]");
    await diff.getByText("3 changed files", { exact: true }).waitFor();
    await diff.getByText("search.ts", { exact: true }).waitFor();
    assert.equal(await diff.getByRole("button", { name: "Review changes", exact: true }).count(), 0);
    assert.equal(await diff.getByRole("button", { name: "Hide", exact: true }).count(), 1);
    await shot("5-finished");
    await worked.click();
    assert.equal(await worked.getAttribute("aria-expanded"), "true");
    const run = view().locator('[data-native-chat-tool-run-state="settled"]').filter({ hasText: "Read 1 file, edited 2 files, and ran 2 commands" });
    await run.waitFor();
    assert.equal(await view().getByText(/Thought for 6s/).isVisible(), false);
    await run.click();
    await run.getByText(/1 failed/).waitFor();
    await view().locator("[data-native-chat-tool-run-members]").getByText(/Thought for 6s/).waitFor({ state: "visible" });
    assert.equal(await view().getByText("Tool failed", { exact: true }).count(), 0);
    assert.equal(await view().getByText(/^Thought$/).count(), 0);
    await view().getByRole("button", { name: /^Interrupted after 7s/ }).click();
    await view().locator('[data-native-chat-tool-run-state="settled"]').getByText("git mv src/search.ts src/query.ts", { exact: true }).waitFor();
    await shot("5-finished-opened");

    await open("cyc-queue");
    await view().getByText("Also mention the new page size default.").first().waitFor();
    await view().getByText("Then open a pull request.").first().waitFor();
    await shot("6-queue");

    await open("cyc-mail");
    const mail = view().locator('[data-native-chat-agent-mail="escalation"]');
    await mail.getByText("Build verification", { exact: true }).waitFor();
    await mail.getByText("Worker finished its turn without a report", { exact: true }).waitFor();
    assert.equal(await view().locator(".orch-envelope").count(), 0);
    assert.equal(await view().locator("[data-native-chat-turn-status]").count(), 0);
    await shot("7-mail");
    await view().locator('[data-native-chat-message-id="m4"] .native-chat-row-actions > span').hover();
    await page.getByRole("tooltip", { name: "Worked for 18s" }).waitFor();
    await mail.getByRole("button").first().click();
    await view().getByText(/I checked the docs links; two are broken\./).waitFor();
    await shot("7-mail-opened");

    await open("cyc-long");
    await view().getByRole("button", { name: /^Worked for/ }).click();
    const longRun = view().locator('[data-native-chat-tool-run-state="settled"]').filter({ hasText: "Ran 60 commands and edited 1 file" });
    const settle = (element) => element.evaluate(async (node) => {
      const frame = () => new Promise(requestAnimationFrame);
      await frame();
      const row = node.closest("[data-index]");
      const transitions = row.getAnimations({ subtree: true }).filter((animation) => animation instanceof CSSTransition);
      await Promise.allSettled(transitions.map((animation) => animation.finished));
      await frame();
      await frame();
    });
    await longRun.waitFor();
    await settle(longRun);
    const top = (await longRun.boundingBox()).y;
    await longRun.click();
    const members = view().locator("[data-native-chat-tool-run-members]");
    await members.locator("[data-native-chat-tool-run-windowed]").waitFor();
    await settle(members);
    const expandedTop = (await longRun.boundingBox()).y;
    assert.ok(Math.abs(expandedTop - top) <= 1, JSON.stringify({ top, expandedTop }));
    const drawnRows = await members.locator("[data-native-chat-tool-run-row]").count();
    assert.ok(drawnRows > 0 && drawnRows < 61, "drawn rows " + drawnRows);
    assert.equal(await members.locator("[data-native-chat-tool-run-row][data-index]").count(), 0);
    assert.equal(await members.locator("[data-native-chat-tool-run-row][data-tool-index]").count(), drawnRows);
    const scroller = view().locator("[data-native-chat-scroll]");
    for (let i = 0; i < 40; i++) {
      if (await members.locator('[data-native-chat-diff-card="packages/core/src/index.ts"]').count()) break;
      const { before, after } = await scroller.evaluate(async (node) => {
        node.scrollTop += 240;
        const before = node.scrollTop;
        for (let frame = 0; frame < 4; frame++) await new Promise(requestAnimationFrame);
        return { before, after: node.scrollTop };
      });
      assert.ok(after >= before - 1, JSON.stringify({ before, after }));
    }
    const card = members.locator('[data-native-chat-diff-card="packages/core/src/index.ts"]');
    await card.getByText("index.ts", { exact: true }).waitFor();
    await card.getByRole("button", { expanded: false }).click();
    const code = card.locator("[data-native-chat-code-content]");
    await code.getByText("const result = run();").waitFor();
    await settle(code);
    assert.equal(await code.locator('[role="separator"]').count(), 1);
    assert.match(await code.innerText(), /41\s*\+?\s*const result = run\(\);/);
    assert.equal(await code.locator('[data-native-chat-diff-line="add"]').filter({ hasText: "const result = run();" }).count(), 1);
    assert.ok((await members.locator("[data-native-chat-tool-run-row]").count()) < 61);
    await card.scrollIntoViewIfNeeded();
    await shot("8-long-run");

    await open("cyc-plan");
    const plan = page.getByRole("group", { name: "Review proposed plan" });
    await plan.getByText(/Split the tokenizer/).waitFor();
    await plan.getByText("plans/parser.md", { exact: true }).waitFor();
    await plan.getByRole("button", { name: "Approve plan" }).waitFor();
    await plan.getByRole("button", { name: "Keep planning" }).waitFor();
    assert.equal(await plan.getByRole("textbox").count(), 0);
    await page.waitForTimeout(250);
    await page.locator("[data-native-chat-root]:not([data-parked] *, .chat-layer[inert] *):visible").screenshot({ path: path.join(out, "9-plan.png"), animations: "disabled", caret: "hide" });

    assert.deepEqual(errors, []);
    await page.close();
    console.log("Agent cycle rows passed");
  } finally {
    await browser.close();
    await preview.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
