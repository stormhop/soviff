const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-new-workspace-");
  let browser;
  try {
    const repo = path.join(preview.dir, "notebook");
    execFileSync("git", ["init", "-q", "-b", "main", repo]);
    await fs.writeFile(
      path.join(repo, "soviff.yaml"),
      'scripts:\n  setup: |\n    test ! -f "$SOVIFF_ROOT_PATH/fail-setup"\n    echo "$SOVIFF_WORKSPACE_NAME" > installed\nsetupAgentStartupPolicy: wait-for-setup\n',
    );
    execFileSync("git", ["-C", repo, "add", "."]);
    execFileSync("git", [
      "-C",
      repo,
      "-c",
      "user.name=Smoke",
      "-c",
      "user.email=smoke@localhost",
      "commit",
      "-qm",
      "fixture",
    ]);
    await fs.writeFile(
      path.join(repo, ".git", "hooks", "post-checkout"),
      "#!/bin/sh\nsleep 2\n",
      { mode: 0o700 },
    );
    const fake = path.join(preview.dir, "fakeagent");
    execFileSync("go", ["build", "-o", fake, "./cmd/fakeagent"], {
      cwd: "apps/desktop",
    });
    const scenario = path.join(preview.dir, "scenario");
    await fs.writeFile(
      scenario,
      JSON.stringify({ op: "text_delta", text: "Workspace ready" }) + "\n",
    );
    browser = await chromium.launch();
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });
    page.setDefaultTimeout(10000);
    const post = async (op, data) => {
      const r = await page.request.post(preview.url + "/api/" + op, { data });
      assert.equal(r.status(), 200, await r.text());
      return r.json();
    };
    const project = await post("project/add", { path: repo });
    await post("agent/configure", {
      agent: {
        providers: [
          {
            id: "fake",
            name: "Test agent",
            kind: "fake",
            model: "fake-pro",
            binary: fake,
            scenario,
          },
          {
            id: "antigravity",
            name: "Antigravity",
            kind: "acp",
            binary: process.execPath,
            args: [path.resolve("tests/lib/acp-fixture.cjs"), preview.dir],
            model: "small",
          },
        ],
      },
    });
    const [primary] = await post("workspaces/list", { projectId: project.id });
    await page.goto(preview.url + "/#screen=workspaces&ws=" + primary.id);
    await page.getByRole("button", { name: "Filter workspace visibility" }).click();
    await page.getByRole("menuitemcheckbox", { name: "Workspace details" }).click();
    const dialog = page.getByRole("dialog", {
      name: "New worktree",
      exact: true,
    });
    const shots = process.env.REVIEW_SCREENSHOTS;
    async function shot(name) {
      if (shots) {
        await fs.mkdir(shots, { recursive: true });
        await page.screenshot({
          path: path.join(shots, name + ".png"),
          animations: "disabled",
        });
      }
    }
    let hosted = "GitHub";
    await page.route("**/api/hosted/source", (route) => {
      const id = route.request().postDataJSON().projectId;
      return route.fulfill({ json: id === project.id ? hosted : id });
    });
    const issueUrls = {
      GitHub: "https://github.com/acme/demo/issues/42",
      GitLab: "https://gitlab.com/acme/demo/-/issues/42",
      Jira: "https://acme.atlassian.net/browse/DEV-42",
    };
    await page.route("**/api/hosted/tasks", (route) => {
      const id = route.request().postDataJSON().projectId;
      return route.fulfill({
        json: [
          {
            id: "42",
            title: "Review project defaults",
            url: issueUrls[id === project.id ? hosted : id],
          },
        ],
      });
    });
    for (const [width, height] of [
      [1440, 900],
      [1180, 800],
    ]) {
      hosted = width === 1440 ? "GitHub" : "GitLab";
      await page.setViewportSize({ width, height });
      for (const theme of ["light", "dark"]) {
        await post("settings/set", { patch: { themeMode: theme } });
        await page.reload();
        await page.waitForFunction(
          (dark) =>
            document.documentElement.classList.contains("dark") === dark,
          theme === "dark",
        );
        await page.keyboard.press("Meta+Shift+n");
        await dialog.waitFor();
        await dialog.getByText("soviff.yaml", { exact: true }).waitFor();
        for (const tab of [
          "Auto",
          hosted,
          "Jira",
          "Branch",
          "Name",
        ]) {
          await dialog.getByRole("tab", { name: tab, exact: true }).click();
          if (Object.hasOwn(issueUrls, tab)) {
            await dialog
              .getByRole("button", { name: /Review project defaults/ })
              .click();
            await dialog.getByRole("button", { name: /^Clear / }).waitFor();
          }
          await shot(theme + "-" + width + "-" + tab.toLowerCase());
        }
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "detached" });
      }
    }
    await page.keyboard.press("Meta+Shift+n");
    await page.evaluate(
      () =>
        new Promise((resolve, reject) => {
          const stream = new EventSource("/api/events");
          window.workspaceProgress = [];
          for (const type of ["workspace.created", "workspace.updated"]) {
            stream.addEventListener(type, (e) =>
              window.workspaceProgress.push(JSON.parse(e.data)),
            );
          }
          stream.onopen = () => resolve();
          stream.onerror = () =>
            reject(new Error("Workspace event stream unavailable"));
        }),
    );
    await dialog.getByLabel("Workspace source").fill("Test setup");
    const agentPicker = dialog.getByLabel("Agent", { exact: true });
    await agentPicker.click();
    await page.getByRole("option", { name: /Antigravity/ }).click();
    assert.equal(await agentPicker.innerText(), "Antigravity");
    await dialog.getByLabel("Permissions", { exact: true }).waitFor();
    await agentPicker.click();
    await page
      .getByRole("option", { name: "Test agent", exact: false })
      .click();
    await dialog.getByPlaceholder("Write a note").fill("Prepare the workspace");
    const destination = dialog.locator(".nw-destination code");
    await destination.first().filter({ hasText: "test-setup" }).waitFor();
    const [branch, folder] = await destination.allTextContents();
    const result = page.waitForResponse((r) =>
      r.url().endsWith("/api/workspace/create"),
    );
    await dialog.getByRole("button", { name: /^Create / }).click();
    const workspace = await (await result).json();
    assert.equal(workspace.setupState, "creating");
    assert.equal(workspace.branch, branch);
    assert.equal(workspace.path, folder);
    await page.getByLabel("Test setup", { exact: true }).first().waitFor();
    await shot("creating");
    const trust = page.getByRole("dialog", {
      name: /Run setup for Test setup/,
    });
    await trust.locator("pre").filter({ hasText: "installed" }).waitFor();
    await shot("trust");
    await trust.getByRole("button", { name: "Run setup now" }).click();
    async function waitForState(id, state) {
      const deadline = Date.now() + 15000;
      let workspace;
      do {
        workspace = (
          await post("workspaces/list", { projectId: project.id })
        ).find((w) => w.id === id);
        if (workspace?.setupState === state) return workspace;
        if (workspace?.setupState === "failed")
          throw new Error(workspace.setupError);
        await new Promise((resolve) => setTimeout(resolve, 80));
      } while (Date.now() < deadline);
      throw new Error(
        "Timed out waiting for " + state + ": " + JSON.stringify(workspace),
      );
    }
    const ready = await waitForState(workspace.id, "ready");
    assert.equal(
      (
        await fs.readFile(path.join(workspace.path, "installed"), "utf8")
      ).trim(),
      "test-setup",
    );
    await page.getByText("Workspace ready", { exact: true }).first().waitFor();
    const snapshot = await post("thread/get", { id: ready.startupThreadId });
    assert.equal(
      new URLSearchParams(new URL(page.url()).hash.slice(1)).get("tab"),
      "chat:" + ready.startupThreadId,
    );
    assert.equal(
      await page
        .getByRole("tab", { name: snapshot.thread.title, exact: true })
        .getAttribute("aria-selected"),
      "true",
    );
    const setupTab = page.getByRole("tab", { name: "Setup", exact: true });
    await setupTab.waitFor();
    assert.equal(await setupTab.getAttribute("aria-selected"), "false");
    assert.ok(JSON.stringify(snapshot.items).includes("Prepare the workspace"));
    await fs.writeFile(path.join(repo, "fail-setup"), "");
    const failed = await post("workspace/create", {
      projectId: project.id,
      name: "Failed setup",
    });
    const confirm = page.getByRole("dialog", {
      name: "Run setup for Failed setup?",
    });
    await confirm.getByRole("button", { name: "Run setup now" }).click();
    const failure = await waitForState(failed.id, "failed");
    assert.match(failure.setupError, /exit status/);
    await page.getByLabel("Failed setup", { exact: true }).first().waitFor();
    await shot("failed");
    const states = await page.evaluate(
      (id) =>
        window.workspaceProgress
          .filter((e) => e.data.id === id)
          .map((e) => e.data.setupState),
      workspace.id,
    );
    for (const state of ["creating", "setup", "needs-trust", "ready"])
      assert.ok(states.includes(state), JSON.stringify(states));
    console.log("New workspace smoke passed");
  } finally {
    await browser?.close();
    await preview.close();
  }
}
smoke().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
