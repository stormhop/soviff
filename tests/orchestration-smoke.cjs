const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const playwright = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke() {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "soviff-crew-home-"));
  const preview = await startTempPreview("soviff-crew-", {
    ...process.env,
    HOME: home,
    CODEX_HOME: path.join(home, ".codex"),
    CLAUDE_CONFIG_DIR: path.join(home, ".claude"),
  });
  let browser;
  try {
    const build = (target, source) =>
      execFileSync("go", ["build", "-o", target, source], {
        cwd: "apps/desktop",
      });
    const cli = path.join(preview.dir, "soviff");
    const binary = path.join(preview.dir, "fakeagent");
    build(cli, "./cmd/soviff");
    build(binary, "./cmd/fakeagent");
    const repo = path.join(preview.dir, "release-check");
    execFileSync("git", ["init", "-q", repo]);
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
    const post = async (route, data = {}) => {
      const res = await fetch(preview.url + "/api/" + route, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      const value = await res.text();
      assert.equal(res.status, 200, value);
      return JSON.parse(value);
    };
    const plan = "Run release checks";
    const command = (...args) => ({
      op: "soviff",
      args: ["orchestration", ...args],
      when: plan,
    });
    const coordinator = [command("run-create", "--objective", plan)];
    const providers = [];
    async function fixture(id, steps) {
      const scenario = path.join(preview.dir, id + ".jsonl");
      await fs.writeFile(
        scenario,
        steps.map((step) => JSON.stringify(step)).join("\n"),
      );
      providers.push({
        id,
        name: id,
        kind: "fake",
        binary,
        scenario,
        model: "fixture",
      });
    }
    for (const [agent, title] of [
      ["build-check", "Build verification"],
      ["schema-check", "Schema verification"],
    ]) {
      coordinator.push(
        command("task-create", "--task-title", title, "--spec", title),
      );
      coordinator.push(
        command(
          "worker-start",
          "--task",
          "$taskId",
          "--worktree",
          "new-child",
          "--name",
          title,
          "--agent",
          agent,
          "--keep-open",
        ),
      );
      await fixture(agent, [
        { op: "sleep", ms: agent === "build-check" ? 350 : 800 },
        {
          op: "soviff",
          args: [
            "orchestration",
            "send",
            "--type",
            "worker_done",
            "--to",
            "coordinator",
            "--subject",
            title,
            "--body",
            title + " passed.",
            "--task-id",
            "$taskId",
            "--dispatch-id",
            "$dispatchId",
            "--outcome",
            "succeeded",
          ],
        },
      ]);
    }
    coordinator.push(
      {
        op: "text_delta",
        when: plan,
        text: "Both checks have been dispatched.",
      },
      {
        op: "text_delta",
        when: "[Soviff mail · worker_done] Build",
        text: "Build verification passed.",
      },
      {
        op: "text_delta",
        when: "[Soviff mail · worker_done] Schema",
        text: "Both workers reported success. Build and schema checks passed.",
      },
    );
    await fixture("coordinator", coordinator);
    await post("agent/configure", { agent: { providers } });
    await post("settings/set", {
      patch: {
        provider: "coordinator",
        orchestrationEnabled: true,
        dashboardShowIdle: true,
      },
    });
    const project = await post("project/add", { path: repo });
    const [main] = await post("workspaces/list", { projectId: project.id });
    const thread = await post("chat/create", {
      workspaceId: main.id,
      title: "Release coordinator",
      provider: "coordinator",
    });
    await post("thread/send", { id: thread.id, repo, prompt: plan });
    const until = async (read, done) => {
      let value;
      for (let i = 0; i < 200; i++) {
        value = await read();
        if (done(value)) return value;
        await new Promise((r) => setTimeout(r, 150));
      }
      throw new Error("Timed out: " + JSON.stringify(value).slice(-6000));
    };
    const snap = await until(
      () => post("thread/get", { id: thread.id }),
      (s) => JSON.stringify(s.items).includes("Both workers reported success."),
    );
    assert.equal(
      snap.items.filter(
        (i) =>
          i.kind === "user_message" &&
          i.payload.text.startsWith("[Soviff mail · worker_done]"),
      ).length,
      2,
    );
    const workers = await post("orchestration/workers", {
      threadId: thread.id,
    });
    assert.equal(workers.length, 2);
    for (const w of workers) {
      assert.equal(w.status, "succeeded");
      assert.equal(w.keepOpen, true);
      assert.equal(w.releasedAt, null);
    }
    const workspaces = await post("workspaces/list", { projectId: project.id });
    assert.equal(workspaces.filter((w) => w.parentId === main.id).length, 2);
    const dashboard = await post("dashboard/list");
    const children = dashboard.find((a) => a.id === thread.id).children;
    assert.equal(children.length, 2);
    for (const worker of workers)
      assert.ok(children.some((child) => child.workspaceId === worker.workspaceId && child.threadId === worker.threadId));
    browser = await playwright[process.env.REVIEW_BROWSER || "chromium"].launch();
    const page = await browser.newPage({ reducedMotion: "reduce", locale: "en-US" });
    page.on("pageerror", (e) => console.error(e.message));
    const shots = process.env.STAGE20_SHOTS;
    async function capture(name) {
      if (!shots) return;
      await fs.mkdir(shots, { recursive: true });
      for (const [width, height] of [
        [1440, 900],
        [1180, 800],
      ]) {
        await page.setViewportSize({ width, height });
        for (const theme of ["dark", "light"]) {
          await page.emulateMedia({ colorScheme: theme });
          await page.waitForFunction(
            (t) =>
              document.documentElement.classList.contains("dark") ===
              (t === "dark"),
            theme,
          );
          await page.screenshot({
            path: path.join(shots, name + "-" + theme + "-" + width + ".png"),
            animations: "disabled",
          });
        }
      }
    }
    await page.goto(
      preview.url +
        "/#screen=workspaces&ws=" +
        main.id +
        "&thread=" +
        thread.id,
    );
    const roster = page.getByRole("button", { name: "Orchestration workers", exact: true }).first();
    await roster.click();
    const menu = page.getByRole("region", { name: "Orchestration workers" }).first();
    await menu.locator("[data-worker-dock-row] button").first().waitFor();
    assert.equal(await page.locator("[data-native-chat-agent-mail]:visible").count(), 2);
    await capture("coordinator");
    await menu.getByRole("button", { name: "Actions for Build verification" }).click();
    await page.getByRole("menuitem", { name: "Worker details…" }).click();
    const detail = page.getByRole("dialog", { name: "Build verification" });
    await detail.getByText("Dispatch ID", { exact: true }).waitFor();
    await capture("worker-details");
    await detail.getByRole("button", { name: "Open worker chat" }).click();
    await page.getByRole("tab", { name: "Build verification", exact: true }).waitFor();
    const panes = page.getByRole("button", {
      name: "Pane actions",
      exact: true,
    });
    assert.equal(await panes.count(), 2);
    const verification = workers.find((w) => w.title === "Build verification");
    const verifyRow = page.locator('[data-sidebar-chat="' + verification.threadId + '"]');
    const verifyBranch = page.locator('[data-workspace-card="' + verification.workspaceId + '"] .ws-chat-branch');
    const coordinatorRow = page.locator('[data-sidebar-chat="' + thread.id + '"]');
    const checkSplit = async () => {
      await page.locator(".worker-breadcrumb").getByRole("button", { name: "Release coordinator" }).waitFor();
      await verifyBranch.waitFor();
      assert.equal(await panes.count(), 2);
      assert.equal(new URLSearchParams(new URL(page.url()).hash.slice(1)).get("ws"), main.id);
      assert.equal(await page.locator("[data-native-chat-root]:visible").count(), 2);
    };
    await checkSplit();
    const split = await until(
      () => post("workspace/layout/get", { workspaceId: main.id }),
      (layout) => layout?.groups.length === 2,
    );
    const linked = split.tabs.find((tab) => tab.entityId === verification.threadId);
    assert.equal(linked.location.linkedWorkspaceId, verification.workspaceId);
    assert.notEqual(verification.workspaceId, main.id);
    await page.reload();
    await checkSplit();
    await coordinatorRow.click();
    await page.locator('[data-sidebar-chat="' + thread.id + '"][aria-current="true"]').waitFor();
    await verifyRow.click();
    await page.locator('[data-sidebar-chat="' + verification.threadId + '"][aria-current="true"]').waitFor();
    await checkSplit();
    await page.locator(".worker-breadcrumb").getByRole("button", { name: "Release coordinator" }).click();
    await page.locator('[data-sidebar-chat="' + thread.id + '"][aria-current="true"]').waitFor();
    await checkSplit();
    if (!(await menu.isVisible())) await roster.click();
    await menu.locator("[data-worker-dock-row] button").first().click();
    assert.equal(await panes.count(), 2);
    await verifyRow.click({ button: "middle" });
    await verifyRow.waitFor({ state: "detached" });
    await coordinatorRow.waitFor();
    await page.getByRole("button", { name: "Reopen tab", exact: true }).click();
    await verifyBranch.waitFor();
    await page.locator(".worker-breadcrumb").waitFor();
    assert.equal(new URLSearchParams(new URL(page.url()).hash.slice(1)).get("ws"), main.id);
    const restored = await post("thread/get", { id: verification.threadId });
    assert.equal(restored.thread.workspaceId, verification.workspaceId);
    await page.goto(preview.url + "/#screen=dashboard");
    const show = page.getByText("Show 2 child agents", { exact: true });
    await show.waitFor();
    await show.click();
    await capture("dashboard");
    const workerLinks = page.locator(".dashboard-children button");
    assert.equal(await workerLinks.count(), 2);
    await workerLinks.filter({ hasText: verification.title }).first().click();
    await page.waitForURL((url) => new URLSearchParams(url.hash.slice(1)).get("tab") === "chat:" + verification.threadId);
    await page.locator(".worker-breadcrumb").waitFor();
    await page.goto(preview.url + "/#screen=settings&sec=orchestration");
    await page
      .getByRole("button", { name: "Install orchestration skill" })
      .waitFor();
    await capture("settings");
    const depth = page.getByLabel("Maximum nested worker depth", { exact: true });
    await depth.fill("2");
    await depth.press("Tab");
    await page.waitForFunction(async () => {
      const response = await fetch("/api/settings/get", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      return (await response.json()).nestedWorkerMaxDepth === 2;
    });
    await page
      .getByRole("button", { name: "Install orchestration skill" })
      .click();
    const install = page.getByRole("dialog", { name: "Install soviff-orchestration" });
    await capture("skill-install");
    await install.getByRole("button", { name: "Install skill", exact: true }).click();
    await page.getByText("Codex · Ready").waitFor();
    await page.getByText("Claude · Ready").waitFor();
    for (const agent of ["claude", "codex"])
      assert.match(
        await fs.readFile(
          path.join(
            home,
            "." + agent,
            "skills",
            "soviff-orchestration",
            "SKILL.md",
          ),
          "utf8",
        ),
        /SOVIFF_CLI_COMMAND/,
      );
    console.log(
      "Coordinator resumed, received exactly two reports and summarized both child workspaces.",
    );
  } finally {
    await browser?.close();
    await preview.close();
    await fs.rm(home, { recursive: true, force: true });
  }
}
smoke().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
