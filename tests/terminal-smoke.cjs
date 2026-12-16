const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { once } = require("node:events");
const { execFileSync, spawn } = require("node:child_process");
const { chromium, webkit } = require(
  process.env.PLAYWRIGHT_MODULE || "playwright",
);
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-terminal-");
  let browser, restarted;
  try {
    const repo = path.join(preview.dir, "example");
    execFileSync("git", ["init", "-q", repo]);
    browser = await (
      process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium
    ).launch();
    const page = await browser.newPage({
        locale: "en-US",
        viewport: { width: 1440, height: 900 },
      }),
      errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    page.setDefaultTimeout(15000);
    await page.addInitScript(() => {
      window.received = "";
      const decoder = new TextDecoder();
      window.WebSocket = class extends WebSocket {
        constructor(url, ...rest) {
          super(url, ...rest);
          if (new URL(url, location.href).pathname !== "/pty") return;
          this.addEventListener("message", (event) => {
            const frame = new Uint8Array(event.data);
            const [version, type, idLength] = frame;
            if (version !== 1) return;
            const payload = frame.subarray(3 + idLength);
            if (type === 1) window.received += decoder.decode(payload.subarray(8), { stream: true });
            if (type === 2) window.received += decoder.decode(payload.subarray(13));
          });
        }
      };
    });
    const post = async (op, data = {}) => {
      const r = await page.request.post(preview.url + "/api/" + op, { data });
      assert.equal(r.status(), 200, await r.text());
      return r.json();
    };
    await fs.writeFile(
      path.join(repo, "soviff.yaml"),
      "scripts: {setup: 'echo setup-ok'}\ndefaultTabs: [{title: Logs, color: '#336699', command: 'echo default-ok'}]\n",
    );
    execFileSync("git", ["-C", repo, "add", "soviff.yaml"]);
    execFileSync("git", [
      "-C",
      repo,
      "-c",
      "user.name=Terminal Test",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "-qm",
      "Terminal fixture",
    ]);
    const project = await post("project/add", { path: repo });
    const [ws] = await post("workspaces/list", { projectId: project.id });
    await post("settings/set", { patch: { terminalShell: "/bin/sh" } });
    const url = preview.url + "/#screen=workspaces&ws=" + ws.id;
    await page.goto(preview.url + "/#screen=settings&sec=terminal");
    await page.getByLabel("Default shell", { exact: true }).waitFor();
    await page.goto(preview.url + "/#screen=settings&sec=quick-commands");
    await page.getByRole("button", { name: "Add command" }).click();
    await page.getByLabel("Label", { exact: true }).fill("Smoke command");
    await page
      .getByLabel("Text", { exact: true })
      .fill("echo quick-$SOVIFF_SMOKE_ID");
    await page.getByLabel("Press Enter").check();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByRole("button", { name: "Edit", exact: true }).waitFor();
    await page.goto(url);
    await page.getByRole("option", { name: /Terminal/ }).click();
    const input = page.getByRole("textbox", { name: "Terminal input" });
    await input.waitFor({ state: "attached" });
    const command = async (s) => {
      await input.focus();
      await page.keyboard.insertText(s);
      await page.keyboard.press("Enter");
    };
    await command("export SOVIFF_SMOKE_ID=$$; echo ready-$SOVIFF_SMOKE_ID");
    await page.waitForFunction(() => /ready-\d+/.test(window.received));
    const pid = await page.evaluate(
      () => window.received.match(/ready-(\d+)/)[1],
    );
    await page.getByRole("button", { name: "Pane actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Quick Commands" }).hover();
    await page.getByRole("menuitem", { name: "Smoke command" }).click();
    await page.waitForFunction(
      (pid) => window.received.includes("quick-" + pid),
      pid,
    );
    const shots = process.env.REVIEW_SCREENSHOTS;
    async function shot(name) {
      if (!shots) return;
      await fs.mkdir(shots, { recursive: true });
      for (const [width, height] of [
        [1440, 900],
        [1180, 800],
      ]) {
        await page.setViewportSize({ width, height });
        for (const theme of ["dark", "light"]) {
          await page.evaluate((t) => {
            document.documentElement.classList.toggle("dark", t === "dark");
            document.documentElement.dataset.theme = t;
          }, theme);
          await page.waitForTimeout(100);
          await page.screenshot({
            path: path.join(shots, name + "-" + theme + "-" + width + ".png"),
          });
        }
      }
    }
    await command("printf 'Build complete\\nAll checks passed\\n'");
    await page.waitForFunction(() =>
      window.received.includes("Build complete\r\nAll checks passed"),
    );
    await shot("terminal");
    await input.focus();
    await page.keyboard.press("Meta+f");
    await page
      .getByRole("textbox", { name: "Search terminal" })
      .fill("Build complete");
    await page.locator("[data-terminal-search-root]").getByText(/^[1-9]\d*\/[1-9]\d*$/).waitFor();
    await shot("search");
    await page.keyboard.press("Escape");
    await page.getByRole("tab", { selected: true }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Split right" }).waitFor();
    await shot("tab-menu");
    await page.keyboard.press("Escape");
    await command("stty -onlcr; seq 1 100000; stty onlcr");
    await page.waitForFunction(() => window.received.includes("\n100000\n"));
    const seq = await page.evaluate(() =>
      window.received.includes(
        Array.from({ length: 100000 }, (_, i) => i + 1).join("\n") + "\n",
      ),
    );
    if (!seq) {
      const detail = await page.evaluate(() => {
        const text = window.received,
          start = text.indexOf("\n1\n") + 1;
        const lines = text.slice(start).split("\n");
        const at = lines.findIndex(
          (line, i) => i < 100000 && line !== String(i + 1),
        );
        return {
          length: text.length,
          start,
          at,
          lines: lines.slice(Math.max(0, at - 2), at + 4),
        };
      });
      assert.fail("Unexpected sequence " + JSON.stringify(detail));
    }
    await page.reload();
    await page.waitForFunction(() => /\n(?:\x1b\[\d+C)?100000\r?\n/.test(window.received));
    const exited = once(preview.process, "exit");
    preview.process.kill("SIGTERM");
    await exited;
    restarted = spawn(
      path.join(preview.dir, "preview"),
      ["-listen", new URL(preview.url).host, "-state", preview.state],
      { cwd: path.resolve("apps/desktop"), stdio: "ignore" },
    );
    for (let i = 0; i < 100; i++) {
      try {
        if ((await fetch(preview.url)).ok) break;
      } catch {}
      await new Promise((r) => setTimeout(r, 50));
    }
    await page.goto(url);
    await input.waitFor({ state: "attached" });
    await page.waitForFunction(() => window.received.includes("100000"));
    await page.locator(".xterm-screen:visible").click();
    await page.waitForFunction(() => document.activeElement?.classList.contains("xterm-helper-textarea"));
    const restored = await post("pty/list", { workspaceId: ws.id });
    assert.ok(restored.some((session) => String(session.pid) === pid), "Expected the original shell");
    await command("echo resumed-$SOVIFF_SMOKE_ID");
    await page.waitForFunction(
      (pid) => window.received.includes("resumed-" + pid),
      pid,
    );
    for (let i = 0; i < 20; i++) {
      await page.getByRole("button", { name: "New tab", exact: true }).click();
      await page
        .getByRole("group", { name: "New tab actions" })
        .getByRole("menuitem", { name: "New Terminal", exact: true })
        .click();
      await input.waitFor({ state: "attached" });
    }
    assert.equal(await page.locator(".terminal-grid:visible").count(), 1);
    assert.equal((await post("pty/list", { workspaceId: ws.id })).length, 21);
    await page.goto(preview.url + "/#screen=settings&sec=quick-commands");
    await page.getByRole("button", { name: "Add command" }).click();
    await page.getByLabel("Label", { exact: true }).fill("Review prompt");
    await page.getByRole("combobox", { name: /^Scope/ }).click();
    await page.getByRole("option", { name: project.displayName, exact: true }).click();
    await shot("quick-command");
    await page.getByRole("combobox", { name: /^Kind/ }).click();
    await page.getByRole("option", { name: "Prompt", exact: true }).click();
    await page
      .getByLabel("Text", { exact: true })
      .fill("Review this workspace.");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByText("Review prompt", { exact: true }).waitFor();
    const binary = path.join(preview.dir, "fakeagent");
    execFileSync("go", ["build", "-o", binary, "./cmd/fakeagent"], { cwd: "apps/desktop" });
    await post("agent/configure", {
      agent: { providers: [{ id: "fake", name: "Test", kind: "fake", binary, model: "fake-pro" }] },
    });
    const chat = await post("chat/create", {
      provider: "fake",
      workspaceId: ws.id,
      title: "Review notes",
    });
    await page.goto(url + "&tab=chat:" + chat.id);
    await page
      .getByRole("tab", { name: "Review notes", exact: true })
      .waitFor();
    await page.getByRole("button", { name: "Pane actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Quick Commands" }).hover();
    await page.getByRole("menuitem", { name: "Review prompt", exact: true }).press("Enter");
    await page.locator('[contenteditable="true"]').filter({ hasText: "Review this workspace." }).waitFor();
    const worktree = await post("workspace/create", {
      projectId: project.id,
      name: "Terminal setup",
    });
    async function waitSetup(state) {
      for (let i = 0; i < 100; i++) {
        const rows = await post("workspaces/list", { projectId: project.id });
        const row = rows.find((w) => w.id === worktree.id);
        if (row?.setupState === state) return row;
        if (row?.setupState === "failed") throw Error(row.setupError);
        await new Promise((r) => setTimeout(r, 70));
      }
      throw Error("Setup timed out: " + state);
    }
    const pending = await waitSetup("needs-trust");
    await post("project/hooks/trust", {
      id: pending.id,
      hash: pending.setupHash,
      decision: "run",
    });
    await waitSetup("ready");
    await page.goto(preview.url + "/#screen=workspaces&ws=" + worktree.id);
    await page.getByRole("tab", { name: "Setup", exact: true }).click();
    await page.waitForFunction(() => window.received.includes("setup-ok"));
    await page.getByRole("tab", { name: "Logs", exact: true }).click();
    await page.waitForFunction(() => window.received.includes("default-ok"));
    await post("pty/kill-all");
    await page
      .getByRole("tab", { name: "Logs", exact: true })
      .waitFor({ state: "detached" });
    await page.waitForURL(/#\/welcome$/);
    await page.reload();
    await page.locator("[data-welcome-workspace] .home-context").waitFor();
    await page.locator("[data-welcome-workspace] [data-native-chat-prompt-editor]").waitFor();
    assert.equal(await page.locator("[data-workspace-layout]").count(), 0);
    assert.equal((await post("pty/list")).length, 0);
    assert.deepEqual(errors, []);
    console.log(
      "Echo, 100000 lines, replay, warm reconnect, 20 parked tabs, Quick Commands, Setup, default tabs and kill-all passed",
    );
  } finally {
    await browser?.close();
    if (restarted) {
      const exited = once(restarted, "exit");
      restarted.kill("SIGTERM");
      await exited;
    }
    await preview.close();
  }
}
smoke().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
