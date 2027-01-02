const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function waitForWorkspace(post, projectId, id, expected) {
  const deadline = Date.now() + 20000;
  let workspace;
  do {
    workspace = (await post("workspaces/list", { projectId })).find((item) => item.id === id);
    if (workspace?.setupState === expected) return workspace;
    if (workspace?.setupState === "failed") throw new Error(workspace.setupError);
    await new Promise((resolve) => setTimeout(resolve, 100));
  } while (Date.now() < deadline);
  throw new Error("Timed out waiting for workspace " + expected + ": " + JSON.stringify(workspace));
}

async function smoke() {
  const preview = await startTempPreview("soviff-workspace-redesign-");
  let browser;
  try {
    const repo = path.join(preview.dir, "notebook");
    await fs.mkdir(repo);
    execFileSync("git", ["init", "-q", "-b", "main", repo]);
    await fs.writeFile(path.join(repo, "config.ini"), "[editor]\nwrap=false\n");
    execFileSync("git", ["-C", repo, "add", "config.ini"]);
    execFileSync("git", ["-C", repo, "-c", "user.name=Soviff Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "Initial"]);
    const fake = path.join(preview.dir, "fakeagent");
    execFileSync(process.env.GO_BIN || "/usr/local/go/bin/go", ["build", "-o", fake, "./cmd/fakeagent"], { cwd: "apps/desktop" });
    const scenario = path.join(preview.dir, "wrap.jsonl");
    await fs.writeFile(scenario, [
      { op: "reasoning_delta", text: "Checking the editor defaults." },
      { op: "command", command: "cat config.ini", output: "[editor]\nwrap=false" },
      { op: "approval", kind: "command", always_ask: true, command: "git diff --check", reason: "Check the edited configuration." },
      { op: "file_change", path: "config.ini", write: true, content: "[editor]\nwrap=true\n" },
      { op: "text_delta", text: "Enabled line wrapping in `config.ini`. New editor sessions will wrap long lines." },
      { op: "usage", input: 4000, output_tokens: 800, context: 4800, window: 32000 },
    ].map((step) => JSON.stringify(step)).join("\n") + "\n");
    browser = await (process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium).launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: "en-US", reducedMotion: "reduce" });
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const post = async (route, data = {}) => {
      const response = await page.request.post(preview.url + "/api/" + route, { data });
      assert.equal(response.status(), 200, await response.text());
      return response.json();
    };
    await post("settings/set", { patch: { checkpoints: { enabled: true }, onboarding: { done: true }, provider: "local", mode: "ask" } });
    const project = await post("project/add", { path: repo });
    await post("agent/configure", { agent: { providers: [{ id: "local", kind: "fake", name: "Local agent", binary: fake, scenario, model: "fake-pro" }] } });
    const [primary] = await post("workspaces/list", { projectId: project.id });
    assert.equal(primary.path, await fs.realpath(repo));
    await page.goto(preview.url + "/#screen=workspaces&ws=" + primary.id);
    await page.locator(".workspace-landing").getByText("New chat", { exact: true }).waitFor();
    await page.keyboard.press("Meta+Shift+n");
    const dialog = page.getByRole("dialog", { name: "New worktree", exact: true });
    await dialog.waitFor();
    await dialog.getByRole("tab", { name: "Name", exact: true }).click();
    await dialog.getByLabel("Workspace source").fill("Enable line wrapping");
    const createdResponse = page.waitForResponse((response) => response.url().endsWith("/api/workspace/create"));
    await dialog.getByRole("button", { name: "Create workspace", exact: true }).click();
    const creating = await (await createdResponse).json();
    const workspace = await waitForWorkspace(post, project.id, creating.id, "ready");
    assert.notEqual(workspace.path, repo);
    assert.notEqual(workspace.id, primary.id);
    assert.equal(execFileSync("git", ["-C", workspace.path, "branch", "--show-current"], { encoding: "utf8" }).trim(), workspace.branch);
    assert.equal(await fs.readFile(path.join(repo, "config.ini"), "utf8"), "[editor]\nwrap=false\n");
    await page.goto(preview.url + "/#screen=workspaces&ws=" + workspace.id);
    const landing = page.locator(".workspace-landing");
    const createChat = landing.getByText("New chat", { exact: true });
    const chatResponse = page.waitForResponse((response) => response.url().endsWith("/api/chat/create"));
    await createChat.click();
    const thread = await (await chatResponse).json();
    await page.locator("[data-native-chat-prompt-editor]:not([data-parked] *, .chat-layer[inert] *):visible").waitFor();
    const route = new URLSearchParams(new URL(page.url()).hash.slice(1));
    assert.equal(route.get("ws"), workspace.id);
    assert.equal(route.get("tab"), "chat:" + thread.id);
    const composer = page.locator("[data-native-chat-prompt-editor]:not([data-parked] *, .chat-layer[inert] *):visible");
    const sidebarTitle = page.locator(`[data-sidebar-chat="${thread.id}"] .ws-chat-title`);
    await sidebarTitle.filter({ hasText: /^New chat$/ }).waitFor();
    await page.locator("[data-native-chat-prompt-editor]:focus").waitFor({ timeout: 3000 });
    await page.keyboard.type("Enable line wrapping");
    assert.equal(await composer.innerText(), "Enable line wrapping");
    const send = page.waitForResponse((response) => response.url().endsWith("/api/thread/send"));
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const sent = await (await send).json();
    assert.equal(sent.thread.id, thread.id);
    assert.equal(sent.thread.title, "Enable line wrapping");
    await sidebarTitle.filter({ hasText: /^Enable line wrapping$/ }).waitFor();
    assert.equal(sent.thread.workspaceId, workspace.id);
    const approval = page.getByRole("region", { name: "Approval request" });
    await approval.waitFor();
    await page.getByText("Enable line wrapping", { exact: true }).first().waitFor();
    assert.equal(await page.getByRole("button", { name: /Worked for/ }).count(), 0);
    await approval.getByRole("button", { name: /^Allow(?:\s|$)/ }).click();
    await page.getByText(/Enabled line wrapping in/).waitFor();
    const changes = page.locator("[data-native-chat-turn-diff]").getByRole("button", { name: /Open diff:.*config\.ini/ });
    await changes.waitFor();
    await changes.click();
    const diff = page.locator(".combined-diff");
    await diff.waitFor();
    await diff.getByText("config.ini", { exact: true }).last().waitFor();
    await diff.getByText("wrap=true", { exact: true }).waitFor();
    await diff.getByText("wrap=false", { exact: true }).first().waitFor();
    assert.equal(await fs.readFile(path.join(workspace.path, "config.ini"), "utf8"), "[editor]\nwrap=true\n");
    assert.equal(await fs.readFile(path.join(repo, "config.ini"), "utf8"), "[editor]\nwrap=false\n");
    const snapshot = await post("thread/get", { id: thread.id });
    assert.equal(snapshot.thread.workspaceId, workspace.id);
    assert.equal(snapshot.thread.workspacePath, workspace.path);
    await page.goto(preview.url + "/#screen=workspaces&ws=" + workspace.id + "&tab=chat:" + thread.id);
    for (const [width, height] of [[1440, 900], [1180, 800], [940, 800]]) {
      await page.setViewportSize({ width, height });
      for (const theme of ["dark", "light"]) {
        await page.evaluate((value) => document.documentElement.classList.toggle("dark", value === "dark"), theme);
        const layout = await page.evaluate(() => ({
          overflow: document.body.scrollWidth > innerWidth,
          composer: document.querySelector("[data-native-chat-prompt-editor]") && getComputedStyle(document.querySelector("[data-native-chat-prompt-editor]")).fontSize,
          answer: document.querySelector(".msg-assistant") && getComputedStyle(document.querySelector(".msg-assistant")).fontSize,
        }));
        assert.equal(layout.overflow, false, theme + " " + width + "px overflow");
        if (layout.composer) assert.equal(layout.composer, "12px");
        if (layout.answer) assert.equal(layout.answer, "12px");
      }
      const sheet = await page.locator(".workspace-pane").first().boundingBox();
      assert.equal(sheet.y, 8);
      assert.equal(sheet.height, height - 40);
      assert.equal((await page.locator(".workspace-tab-bar[data-top]").first().boundingBox()).height, 44);
      assert.equal((await page.locator(".shell-status").boundingBox()).height, 32);
      assert.equal(await page.locator(".shell-history").count(), 1);
      assert.equal(await page.locator(".workspace-tab-bar[data-lead] .shell-history").count(), 1);
      const style = await page.locator(".workspace-pane").first().evaluate(el => {
        const css = getComputedStyle(el);
        return [css.borderRadius, css.overflow, css.boxShadow !== "none"];
      });
      assert.deepEqual(style, ["12px", "hidden", true]);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await sidebarTitle.click();
    await composer.fill("Left draft");
    await page.getByRole("button", { name: "Pane actions", exact: true }).first().click();
    await page.getByRole("menuitem", { name: "Split right", exact: true }).click();
    await landing.getByText("New chat", { exact: true }).click();
    const panes = page.locator("[data-tab-pane]");
    await page.waitForFunction(() => document.querySelectorAll(".workspace-pane").length === 2);
    const paneBounds = await page.locator(".workspace-pane").evaluateAll(items => items.map(el => {
      const box = el.getBoundingClientRect();
      const css = getComputedStyle(el);
      return { x: box.x, right: box.right, y: box.y, radius: css.borderRadius, overflow: css.overflow, shadow: css.boxShadow !== "none" };
    }));
    assert.equal(paneBounds.length, 2);
    assert.equal(paneBounds[1].x - paneBounds[0].right, 8);
    assert.ok(paneBounds.every(pane => pane.y === 8 && pane.radius === "12px" && pane.overflow === "hidden" && pane.shadow));
    assert.equal((await page.locator(".workspace-divider").boundingBox()).width, 8);
    const splitPrompt = panes.nth(1).locator("[data-native-chat-prompt-editor]:focus");
    await splitPrompt.waitFor({ timeout: 3000 });
    await page.keyboard.type("In the right pane");
    assert.equal(await splitPrompt.innerText(), "In the right pane");
    assert.equal((await panes.first().locator("[data-native-chat-prompt-editor]:not([data-parked] *, .chat-layer[inert] *):visible").innerText()).trim(), "Left draft");
    await page.keyboard.press("Meta+t");
    await page.getByRole("menuitem", { name: /Local agent$/ }).click();
    await splitPrompt.waitFor({ timeout: 3000 });
    await page.keyboard.type("New tab draft");
    assert.equal(await splitPrompt.innerText(), "New tab draft");
    const side = page.locator(".ws-sidebar");
    await side.getByRole("button", { name: "Filter workspace visibility" }).click();
    await page.getByRole("menuitemcheckbox", { name: "Workspace details" }).click();
    const worktreeCard = side.locator(`[data-card="${workspace.id}"]`);
    await worktreeCard.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Delete workspace…", exact: true }).click();
    const removal = page.getByRole("dialog", { name: "Delete " + workspace.displayName + "?" });
    await removal.getByRole("button", { name: "Show details", exact: true }).click();
    await removal.getByText("config.ini", { exact: true }).waitFor();
    await removal.getByRole("button", { name: "Deletion options", exact: true }).click();
    await page.getByRole("menuitem", { name: "Force delete", exact: true }).click();
    await removal.getByRole("button", { name: "Force delete", exact: true }).click();
    await removal.waitFor({ state: "hidden" });
    await assert.rejects(fs.stat(workspace.path), { code: "ENOENT" });
    const remaining = await post("workspaces/list", { projectId: project.id });
    assert.deepEqual(remaining.map((item) => item.id), [primary.id]);
    await page.goto(preview.url + "/#screen=workspaces&ws=" + primary.id);
    assert.equal(new URLSearchParams(new URL(page.url()).hash.slice(1)).get("ws"), primary.id);
    assert.equal(await fs.readFile(path.join(repo, "config.ini"), "utf8"), "[editor]\nwrap=false\n");
    assert.deepEqual(errors, [], errors.join("\n"));
    console.log("PASS: primary workspace, New workspace worktree, chat creation from the landing tab, selected workspace diff, disk isolation, and responsive themes.");
  } finally {
    if (browser) await browser.close();
    await preview.close();
  }
}

smoke().catch((error) => { console.error(error); process.exitCode = 1; });
