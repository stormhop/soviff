const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawn } = require("node:child_process");
const { once } = require("node:events");

function playwrightModule() {
  if (process.env.PLAYWRIGHT_MODULE) return process.env.PLAYWRIGHT_MODULE;
  try {
    return require.resolve("playwright");
  } catch (error) {
    if (error.code !== "MODULE_NOT_FOUND") throw error;
    return path.join(os.homedir(), "GolandProjects/kurlo/node_modules/playwright");
  }
}
const { chromium } = require(playwrightModule());
const root = path.resolve(__dirname, "..");
const desktop = path.join(root, "apps/desktop");
const out = path.join(root, "reports/orca-ui/agent-cycle/soviff");

async function start(dir) {
  const binary = path.join(dir, "preview");
  const frontend = path.join(desktop, "frontend");
  const assets = path.join(dir, "dist");
  execFileSync(process.execPath, [path.join(frontend, "node_modules/vite/bin/vite.js"), "build", "--outDir", assets, "--logLevel", "error"], { cwd: frontend, stdio: "inherit" });
  execFileSync("go", ["build", "-o", binary, "./cmd/preview"], { cwd: desktop });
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
  const browser = await chromium.launch();
  const errors = [];
  try {
    await post(preview.url, "settings/set", { patch: { uiLanguage: "en", themeMode: "dark" } });
    const page = await browser.newPage({ viewport: { width: 1280, height: 820 }, colorScheme: "dark", locale: "en-US", reducedMotion: "no-preference" });
    page.setDefaultTimeout(8000);
    page.on("pageerror", (err) => errors.push(err.message));
    await page.addInitScript(() => localStorage.setItem("soviff.right.panel.harbor-main", JSON.stringify("")));
    const view = () => page.locator("[data-native-chat-root]:visible");
    const open = async (chat) => {
      await page.goto(preview.url + "/#screen=workspaces&ws=harbor-main&tab=chat:" + chat);
      await page.waitForFunction((id) => {
        const root = [...document.querySelectorAll("[data-native-chat-root]")].find((node) => node.getBoundingClientRect().width > 0);
        return root?.querySelector(`[data-native-chat-message-id^="${id}"]`);
      }, { cyc_live: "l1", cyc_think: "t1", cyc_approval: "a1", cyc_question: "q1", cyc_retry: "r1", cyc_errors: "e1", cyc_limit: "u1", cyc_done: "d1", cyc_queue: "k1", cyc_mail: "m", cyc_long: "g0", cyc_plan: "p0" }[chat.replace("-", "_")]);
      await page.evaluate(() => document.fonts.ready);
    };
    const transcript = () => view();
    const shot = async (name) => {
      await page.waitForTimeout(250);
      await transcript().screenshot({ path: path.join(out, name + ".png"), animations: "disabled", caret: "hide" });
    };

    await open("cyc-live");
    await view().locator('[data-native-chat-turn-status="active"]').getByText(/^Working for \d/).waitFor();
    await view().locator('[data-native-chat-tool-run-state="settled"]').getByText("Ran 1 command and edited 1 file", { exact: true }).waitFor();
    await view().locator('[data-native-chat-tool-run-state="live"]').getByText("Running 1 command", { exact: true }).waitFor();
    await view().locator("[data-native-chat-turn-activity]").getByText("Running npm test -- pagination", { exact: true }).waitFor();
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
    const pulse = page.locator('[data-sidebar-chat] .ws-dot[data-state="working"]').first();
    assert.equal(await pulse.evaluate(node => getComputedStyle(node).animationName), "ws-pulse");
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
    await view().locator("[data-native-chat-usage-card]").getByText(/^Back at /).waitFor();
    assert.equal(await errorsRows.count(), 0);
    await view().getByText(/^Failed after /).waitFor();
    await page.screenshot({ path: path.join(out, "4-usage-limit.png"), animations: "disabled", caret: "hide", clip: await transcript().boundingBox() });

    await open("cyc-done");
    const worked = view().getByRole("button", { name: /^Worked for 2m 0s/ });
    await worked.waitFor();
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
    await shot("7-mail");
    await mail.getByRole("button").first().click();
    await view().getByText(/I checked the docs links; two are broken\./).waitFor();
    await shot("7-mail-opened");

    await open("cyc-long");
    await view().getByRole("button", { name: /^Worked for/ }).click();
    const longRun = view().locator('[data-native-chat-tool-run-state="settled"]').filter({ hasText: "Ran 60 commands and edited 1 file" });
    await longRun.click();
    const members = view().locator("[data-native-chat-tool-run-members]");
    await members.locator("[data-native-chat-tool-run-windowed]").waitFor();
    const drawnRows = await members.locator("[data-native-chat-tool-run-row]").count();
    assert.ok(drawnRows > 0 && drawnRows < 61, "drawn rows " + drawnRows);
    const scroller = view().locator("[data-native-chat-scroll]");
    for (let i = 0; i < 40; i++) {
      if (await members.locator('[data-native-chat-diff-card="packages/core/src/index.ts"]').count()) break;
      await scroller.evaluate((node) => { node.scrollTop += 400; });
      await page.waitForTimeout(50);
    }
    const card = members.locator('[data-native-chat-diff-card="packages/core/src/index.ts"]');
    await card.getByText("index.ts", { exact: true }).waitFor();
    await card.getByRole("button", { expanded: false }).click();
    const code = card.locator("[data-native-chat-code-content]");
    await code.getByText("const result = run();").waitFor();
    assert.equal(await code.locator('[role="separator"]').count(), 1);
    assert.match(await code.innerText(), /41\s*\+\s*const result = run\(\);/);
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
    await page.locator("[data-native-chat-root]:visible").screenshot({ path: path.join(out, "9-plan.png"), animations: "disabled", caret: "hide" });

    assert.deepEqual(errors, []);
    await page.close();
    console.log("PASS: agent cycle rows render as in Orca; screenshots in reports/orca-ui/agent-cycle/soviff");
  } finally {
    await browser.close();
    await preview.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
