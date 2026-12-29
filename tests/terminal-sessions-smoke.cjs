const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-terminal-settings-");
  let browser;
  try {
    const repo = path.join(preview.dir, "repo");
    const shell = path.join(preview.dir, "shell-wrapper");
    const argsLog = path.join(preview.dir, "shell-args");
    execFileSync("git", ["init", "-q", "-b", "main", repo]);
    await fs.writeFile(path.join(repo, "file.txt"), "terminal fixture\n");
    execFileSync("git", ["-C", repo, "add", "."]);
    execFileSync("git", [
      "-C",
      repo,
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "-qm",
      "fixture",
    ]);
    await fs.writeFile(shell, '#!/bin/sh\nprintf \'%s\\n\' "$@" > "' + argsLog + '"\nexec /bin/sh\n', { mode: 0o700 });
    const isWebKit = process.env.REVIEW_BROWSER === "webkit";
    browser = await (isWebKit ? webkit : chromium).launch();
    const page = await browser.newPage({
      locale: "en-US",
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });
    page.setDefaultTimeout(12000);
    await page.addInitScript(() => {
      window.received = "";
      Object.defineProperty(navigator.clipboard, "writeText", {
        value: async (text) => {
          window.copied = text;
        },
      });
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
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    const post = async (route, data = {}) => {
      const response = await page.request.post(preview.url + "/api/" + route, { data });
      assert.equal(response.status(), 200, await response.text());
      return response.json();
    };
    const project = await post("project/add", { path: repo });
    const [workspace] = await post("workspaces/list", { projectId: project.id });
    await page.goto(preview.url + "/#screen=settings&sec=terminal&target=default-shell");
    const shellInput = page.getByLabel("Default shell", { exact: true });
    await shellInput.fill(shell);
    await shellInput.press("Enter");
    const argsInput = page.getByLabel("Shell arguments", { exact: true });
    await argsInput.fill("--alpha 'two words'");
    await argsInput.press("Enter");
    const limitInput = page.getByLabel("Running terminal limit", { exact: true });
    await limitInput.fill("1");
    await limitInput.press("Enter");
    const scrollbackInput = page.getByLabel("Scrollback rows", { exact: true });
    const savedScrollback = page.waitForResponse(response =>
      response.url().endsWith("/api/settings/set") && response.request().postDataJSON().patch?.terminalScrollback === 12,
    );
    await scrollbackInput.fill("12");
    await scrollbackInput.press("Enter");
    assert.ok((await savedScrollback).ok());
    await page.getByRole("radio", { name: "Sessions", exact: true }).click();
    await page.getByRole("button", { name: "Manage sessions", exact: true }).waitFor();
    await page.goto(preview.url + "/#screen=workspaces&ws=" + workspace.id);
    await page.getByRole("button", { name: "New tab", exact: true }).last().click();
    let releaseOpen;
    const gate = new Promise((resolve) => { releaseOpen = resolve; });
    await page.route("**/api/pty/open", async (route) => {
      await gate;
      await route.continue();
    }, { times: 1 });
    await page.evaluate(() => {
      document.addEventListener("click", () => {
        const start = performance.now();
        const observer = new MutationObserver(() => {
          if (!document.querySelector(".terminal-grid textarea")) return;
          window.mountMs = Math.round(performance.now() - start);
          observer.disconnect();
        });
        observer.observe(document.body, { childList: true, subtree: true });
      }, { once: true, capture: true });
    });
    const opening = page.waitForRequest((request) => request.url().endsWith("/api/pty/open"));
    await page.getByRole("group", { name: "New tab actions" }).getByRole("menuitem", { name: "New Terminal", exact: true }).click();
    await opening;
    const earlyInput = page.getByRole("textbox", { name: "Terminal input" });
    try {
      await earlyInput.waitFor({ state: "attached" });
      console.log("Terminal mounted before PTY response in", await page.evaluate(() => window.mountMs), "ms");
      await earlyInput.focus();
      await page.keyboard.insertText("echo early-$((3+4))");
      await page.keyboard.press("Enter");
    } finally {
      releaseOpen();
    }
    await page.waitForFunction(() => window.received.includes("early-7"));
    let first;
    for (let i = 0; i < 80 && !first; i++) {
      first = (await post("pty/list", { workspaceId: workspace.id }))[0];
      if (!first) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.ok(first);
    assert.equal(first.shell, shell);
    assert.deepEqual(first.args, ["--alpha", "two words"]);
    assert.equal(first.limit, 1);
    assert.equal(first.scrollback, 12);
    for (let i = 0; i < 80; i++) {
      try {
        await fs.access(argsLog);
        break;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }
    assert.deepEqual((await fs.readFile(argsLog, "utf8")).trim().split("\n"), ["--alpha", "two words"]);
    const blocked = await page.request.post(preview.url + "/api/pty/open", {
      data: {
        id: "second-limited",
        workspaceId: workspace.id,
        cwd: workspace.path,
      },
    });
    assert.equal(blocked.status(), 400, await blocked.text());
    assert.match((await blocked.json()).error, /limit/i);
    await post("pty/input", { id: first.id, data: "exit\r" });
    await page.getByRole("button", { name: "Restart", exact: true }).waitFor();
    const restarted = await post("pty/restart", { id: first.id });
    assert.notEqual(restarted.pid, first.pid);
    assert.equal(restarted.shell, shell);
    assert.deepEqual(restarted.args, ["--alpha", "two words"]);
    assert.equal(restarted.limit, 1);
    assert.equal(restarted.scrollback, 12);

    await page.goto(preview.url + "/#screen=settings&sec=terminal&target=manage-sessions");
    await page.getByRole("radio", { name: "Sessions", exact: true }).click();
    await page.getByRole("button", { name: "Manage sessions", exact: true }).click();
    await page.getByText(workspace.path, { exact: true }).waitFor();
    await page.getByRole("button", { name: "Hide sessions", exact: true }).click();
    await page.getByText(workspace.path, { exact: true }).waitFor({ state: "hidden" });
    await page.getByRole("button", { name: "Manage sessions", exact: true }).click();
    await page.getByRole("button", { name: "Kill session", exact: true }).click();
    const killDialog = page.getByRole("dialog");
    await killDialog.getByRole("button", { name: "Kill session", exact: true }).click();
    await page.getByText("No sessions", { exact: true }).waitFor();
    assert.equal((await post("pty/list")).length, 0);

    await page.goto(preview.url + "/#screen=workspaces&ws=" + workspace.id);
    await page.getByRole("button", { name: "New tab", exact: true }).last().click();
    await page.getByRole("group", { name: "New tab actions" }).getByRole("menuitem", { name: "New Terminal", exact: true }).click();
    const input = page.getByRole("textbox", { name: "Terminal input" });
    await input.waitFor({ state: "attached" });
    await page.goto(preview.url + "/#screen=settings&sec=terminal&target=manage-sessions");
    await page.getByRole("radio", { name: "Sessions", exact: true }).click();
    await page.getByRole("button", { name: "Manage sessions", exact: true }).click();
    await page.getByText(workspace.path, { exact: true }).waitFor();
    await page.getByRole("button", { name: "Kill all sessions", exact: true }).click();
    const allDialog = page.getByRole("dialog");
    await allDialog.getByRole("button", { name: "Kill all", exact: true }).click();
    await page.getByText("No sessions", { exact: true }).waitFor();
    assert.equal((await post("pty/list")).length, 0);

    await page.goto(preview.url + "/#screen=settings&sec=terminal&target=running-terminal-limit");
    const zeroLimit = page.getByLabel("Running terminal limit", { exact: true });
    await zeroLimit.fill("0");
    await zeroLimit.press("Enter");
    await argsInput.fill("");
    await Promise.all([
      page.waitForResponse(
        (r) => r.url().endsWith("/api/settings/set") && r.request().postDataJSON().patch.terminalShellArgs === "",
      ),
      argsInput.press("Enter"),
    ]);
    assert.equal((await post("settings/get")).terminalLimit, 0);
    await page.goto(preview.url + "/#screen=workspaces&ws=" + workspace.id);
    await page.getByRole("button", { name: "New tab", exact: true }).last().click();
    await page.getByRole("group", { name: "New tab actions" }).getByRole("menuitem", { name: "New Terminal", exact: true }).click();
    let zeroSession;
    for (let i = 0; i < 80 && !zeroSession; i++) {
      zeroSession = (await post("pty/list", { workspaceId: workspace.id }))[0];
      if (!zeroSession) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.ok(zeroSession);
    assert.equal(zeroSession.limit ?? 0, 0);
    assert.deepEqual(zeroSession.args, []);
    const another = await page.request.post(preview.url + "/api/pty/open", {
      data: {
        id: "second-default-limit",
        workspaceId: workspace.id,
        cwd: workspace.path,
      },
    });
    assert.equal(another.status(), 200, await another.text());
    await post("pty/kill-all");
    await page.waitForURL((url) => url.hash === "#/welcome");

    await page.goto(preview.url + "/#screen=settings&sec=quick-commands");
    await page.getByRole("button", { name: "Add command", exact: true }).click();
    await page.getByLabel("Label", { exact: true }).fill("UI command");
    await page.getByLabel("Text", { exact: true }).fill("echo from-ui-command");
    await page.getByLabel("Press Enter", { exact: true }).check();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    const button = (name) => page.getByRole("button", { name, exact: true });
    await button("Edit").waitFor();
    const commands = await post("quick-commands/list", { projectId: project.id });
    assert.ok(
      commands.some(
        (command) => command.label === "UI command" && command.enter && command.text === "echo from-ui-command",
      ),
    );
    await page.goto(preview.url + "/#screen=workspaces&ws=" + workspace.id);
    await page.getByRole("button", { name: "New tab", exact: true }).last().click();
    await page.getByRole("group", { name: "New tab actions" }).getByRole("menuitem", { name: "New Terminal", exact: true }).click();
    const terminalInput = page.getByRole("textbox", { name: "Terminal input" });
    await terminalInput.waitFor({ state: "attached" });
    await terminalInput.focus();
    await page.keyboard.insertText("echo terminal-ready");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => window.received.includes("terminal-ready"));
    await page.getByRole("button", { name: "Pane actions" }).click();
    await page.getByRole("menuitem", { name: "Quick Commands" }).hover();
    await page.getByRole("menuitem", { name: "UI command", exact: true }).click();
    await page.waitForFunction(() => window.received.includes("\r\nfrom-ui-command\r\n"));
    await page.goto(preview.url + "/#screen=settings&sec=quick-commands");
    await button("Copy").click();
    assert.equal(await page.evaluate(() => window.copied), "echo from-ui-command");
    await button("Edit").click();
    const text = page.getByRole("textbox", { name: "Text", exact: true });
    await text.fill("cancelled");
    await button("Cancel").click();
    await button("Edit").click();
    assert.equal(await text.inputValue(), "echo from-ui-command");
    await text.fill("echo updated");
    await page.getByLabel("Press Enter", { exact: true }).uncheck();
    await button("Save").click();
    await text.waitFor({ state: "hidden" });
    const [updated] = await post("quick-commands/list", { projectId: project.id });
    assert.equal(updated.text, "echo updated");
    assert.ok(!updated.enter);
    await button("Delete").click();
    await page
      .getByRole("dialog", { name: /Delete UI command/ })
      .getByRole("button", { name: "Delete", exact: true })
      .click();
    await page.getByText("No saved commands").waitFor();
    assert.deepEqual(await post("quick-commands/list", { projectId: project.id }), []);
    assert.deepEqual(errors, [], errors.join("\n"));
    console.log(
      "PASS: Shell fields reach the PTY, limit enforcement blocks a second session, Sessions UI kills one/all, and Quick Commands save and execute.",
    );
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
