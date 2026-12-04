const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const playwright = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
async function run() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "hunklo-automation-"));
  let preview, browser;
  try {
    preview = await startTempPreview();
    const repo = path.join(dir, "notebook");
    execFileSync("git", ["init", "-qb", "main", repo]);
    execFileSync("git", [
      "-C",
      repo,
      "-c",
      "user.name=Tester",
      "-c",
      "user.email=test@example.test",
      "commit",
      "--allow-empty",
      "-qm",
      "Start",
    ]);
    const binary = path.join(dir, "fakeagent");
    execFileSync("go", ["build", "-o", binary, "./cmd/fakeagent"], {
      cwd: "apps/desktop",
    });
    browser = await playwright[process.env.SMOKE_BROWSER || "chromium"].launch();
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
    });
    page.setDefaultTimeout(12000);
    const post = async (route, data = {}) => {
      const res = await page.request.post(preview.url + "/api/" + route, {
        data,
      });
      assert.equal(res.status(), 200, await res.text());
      return res.json();
    };
    await post("agent/configure", {
      agent: {
        providers: [
          {
            id: "fake",
            name: "Test agent",
            kind: "fake",
            binary,
            model: "fake-mini",
          },
        ],
      },
    });
    await post("settings/set", { patch: { provider: "fake" } });
    const project = await post("project/add", { path: repo });
    const btn = (name) => page.getByRole("button", { name, exact: true });
    async function shot(name) {
      const output = process.env.AUTOMATION_SHOTS;
      if (!output) return;
      await fs.mkdir(output, { recursive: true });
      for (const [width, height] of [
        [1440, 900],
        [1180, 800],
      ]) {
        await page.setViewportSize({ width, height });
        for (const theme of ["dark", "light"]) {
          await page.evaluate((t) => {
            document.documentElement.dataset.theme = t;
            document.documentElement.classList.toggle("dark", t === "dark");
          }, theme);
          await page.screenshot({
            path: path.join(output, name + "-" + theme + "-" + width + ".png"),
            animations: "disabled",
          });
        }
      }
      await page.setViewportSize({ width: 1440, height: 900 });
    }
    await page.goto(preview.url + "/#screen=workspaces");
    await btn("Automations").click();
    await btn("Start from a template").click();
    const form = page.getByRole("dialog");
    await form
      .getByRole("combobox", { name: "Project", exact: true })
      .click();
    await page.getByRole("option", { name: project.displayName, exact: true }).click();
    await form
      .getByRole("combobox", { name: "Agent", exact: true })
      .click();
    await page.getByRole("option", { name: "Test agent", exact: true }).click();
    await shot("create");
    await form.getByRole("button", { name: "Create", exact: true }).click();
    await page.getByText("No runs yet.", { exact: true }).waitFor();
    await btn("Pause").click();
    await btn("Enable").waitFor();
    await btn("Run Now").click();
    await page.getByText("✓ succeeded", { exact: true }).waitFor();
    const [a] = await post("automations/list"),
      [r] = await post("automations/runs", { id: a.id });
    assert.equal(r.status, "succeeded");
    const spaces = await post("workspaces/list", { projectId: project.id });
    const w = spaces.find((w) => w.id === r.workspaceId);
    assert.equal(w.creationSource, "automation");
    assert.equal(w.startupThreadId, r.threadId);
    const snap = await post("thread/get", { id: r.threadId });
    assert.equal(snap.thread.workspaceId, w.id);
    assert.equal(snap.turns.length, 1);
    assert.equal(snap.thread.settings.mode, a.permissionMode);
    assert(
      (await post("activity/list")).some(
        (e) =>
          e.id === "automation:" + r.id &&
          e.threadId === r.threadId &&
          e.kind === "automation.succeeded",
      ),
    );
    await btn("Enable").click();
    await btn("Pause").waitFor();
    await shot("detail");
    await page.locator(".automation-back").click();
    await btn("Weekday repo audit").waitFor();
    await btn("Filter").click();
    await page.getByRole("menuitem", { name: "Status", exact: true }).hover();
    await page.getByRole("menuitemradio", { name: "Enabled", exact: true }).click({ steps: 16 });
    await btn("Weekday repo audit").waitFor();
    await shot("list");
    await page.getByLabel("Automation views").getByText("Runs", { exact: true }).click();
    await page.getByText("✓ succeeded", { exact: true }).waitFor();
    await page.getByLabel("Automation views").getByText("Automations", { exact: true }).click();
    await btn("Weekday repo audit").click();
    await btn("Open").click();
    await page.waitForURL((u) => u.hash.includes(r.threadId));
    await page.goto(preview.url + "/#screen=settings&sec=automations");
    await btn("Open automations").click();
    await btn("Weekday repo audit").click();
    await btn("Edit automation").click();
    await form
      .getByRole("combobox", { name: "Workspace", exact: true })
      .click();
    await page.getByRole("option", { name: "Existing workspace", exact: true }).click();
    await form
      .getByRole("combobox", { name: "Existing workspace", exact: true })
      .click();
    await page.getByRole("option", { name: w.displayName, exact: true }).click();
    await form.getByRole("radio", { name: "Reuse", exact: true }).click();
    await form
      .getByRole("combobox", { name: "Schedule", exact: true })
      .click();
    await page.getByRole("option", { name: "Custom cron", exact: true }).click();
    await form.getByLabel("Minute", { exact: true }).fill("75");
    await btn("Save changes").click();
    await form
      .getByRole("alert")
      .filter({ hasText: "five-field cron" })
      .waitFor();
    await form.getByLabel("Minute", { exact: true }).fill("0");
    await btn("Save changes").click();
    await form.waitFor({ state: "hidden" });
    for (let i = 0; i < 2; i++) {
      await btn("Run Now").click();
      await page.waitForFunction(
        (count) =>
          document.querySelectorAll(
            '.automation-run-grid [data-status="succeeded"]',
          ).length === count,
        i + 2,
      );
    }
    const history = await post("automations/runs", { id: a.id });
    assert.equal(history[0].threadId, history[1].threadId);
    assert.equal(history[0].workspaceId, w.id);
    const scenario = path.join(dir, "slow.jsonl");
    await fs.writeFile(
      scenario,
      JSON.stringify({ op: "sleep", ms: 30000 }) + "\n",
    );
    await post("agent/configure", {
      agent: {
        providers: [
          {
            id: "fake",
            name: "Test agent",
            kind: "fake",
            binary,
            model: "fake-mini",
          },
          {
            id: "slow",
            name: "Slow test agent",
            kind: "fake",
            binary,
            model: "fake-mini",
            scenario,
          },
        ],
      },
    });
    const current = await post("automations/get", { id: a.id });
    await post("automations/update", {
      id: a.id,
      automation: {
        ...current,
        enabled: false,
        agent: "slow",
        sessionMode: "fresh",
        timeoutSec: 1,
      },
    });
    await btn("Run Now").click();
    await page
      .getByText("context deadline exceeded", { exact: true })
      .waitFor();
    const [timedOut] = await post("automations/runs", { id: a.id });
    assert.equal(timedOut.status, "failed");
    const interrupted = await post("thread/get", { id: timedOut.threadId });
    assert.equal(interrupted.turns.length, 1);
    assert.notEqual(interrupted.turns[0].status, "running");
    assert.notEqual(interrupted.turns[0].status, "completed");
    assert(
      (await post("activity/list")).some(
        (e) =>
          e.id === "automation:" + timedOut.id &&
          e.kind === "automation.failed",
      ),
    );
    await btn("Delete automation").click();
    await btn("Delete").click();
    await page.getByText("No automations yet").waitFor();
    assert(
      (await post("workspaces/list", { projectId: project.id })).some(
        (row) => row.id === w.id,
      ),
    );
    console.log(
      "Automation smoke passed: create, pause, run, workspace, chat, activity, settings, cron validation, reuse and delete",
    );
  } finally {
    await browser?.close();
    await preview?.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
