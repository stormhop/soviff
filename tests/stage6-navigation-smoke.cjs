const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawn } = require("node:child_process");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");

async function waitForServer(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Server did not start at ${url}`);
}

async function stopPreview(proc) {
  if (!proc || proc.exitCode !== null || proc.signalCode) return;
  proc.kill("SIGTERM");
  await new Promise((resolve) => proc.once("exit", resolve));
}

(async () => {
  const root = process.cwd();
  const desktop = path.join(root, "apps", "desktop");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "soviff-stage6-"));
  const alpha = path.join(dir, "Alpha");
  const beta = path.join(dir, "Beta");
  const state = path.join(dir, "state");
  const previewBin = path.join(dir, "preview");
  const fakeBin = path.join(dir, "fakeagent");
  const port = 20500 + Math.floor(Math.random() * 8000);
  const address = `127.0.0.1:${port}`;
  const url = `http://${address}`;
  let preview;
  let browser;
  try {
    await Promise.all([alpha, beta, state].map((item) => fs.mkdir(item, { recursive: true })));
    execFileSync("go", ["build", "-o", previewBin, "./cmd/preview"], { cwd: desktop, stdio: "inherit" });
    execFileSync("go", ["build", "-o", fakeBin, "./cmd/fakeagent"], { cwd: desktop, stdio: "inherit" });
    for (const repo of [alpha, beta]) {
      const git = (...args) => execFileSync("git", ["-C", repo, ...args], { stdio: "pipe" });
      git("init", "-b", "main");
      git("config", "user.name", "Soviff Test");
      git("config", "user.email", "test@example.invalid");
      await fs.writeFile(path.join(repo, "README.md"), `# ${path.basename(repo)}\n`);
      git("add", ".");
      git("commit", "-m", "Initial");
    }

    const scenarioAlpha = path.join(dir, "alpha.jsonl");
    const scenarioBeta = path.join(dir, "beta.jsonl");
    await fs.writeFile(scenarioAlpha, JSON.stringify({ op: "text_delta", text: "Alpha thread body." }) + "\n");
    await fs.writeFile(scenarioBeta, JSON.stringify({ op: "text_delta", text: "Beta thread body." }) + "\n");

    const startPreview = () => spawn(previewBin, ["-listen", address, "-state", state], { cwd: desktop, stdio: "pipe" });
    preview = startPreview();
    browser = await (process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium).launch({ headless: true });
    const page = await browser.newPage({ locale: "en-US", viewport: { width: 1920, height: 1080 } });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await waitForServer(url);

    const post = async (route, body) => {
      const response = await page.request.post(`${url}/api/${route}`, { data: body });
      assert.equal(response.status(), 200, await response.text());
      return response.json();
    };
    const configure = (scenario) => post("agent/configure", {
      agent: { providers: [{ id: "fake", kind: "fake", name: "Fake agent", binary: fakeBin, scenario, model: "fake-pro" }] },
    });
    const createThread = async (repo, title, scenario, expectedText) => {
      await configure(scenario);
      const project = await post("project/add", { path: repo });
      const workspaces = await post("workspaces/list", { projectId: project.id });
      const workspaceId = workspaces.find(workspace => workspace.isMain).id;
      const thread = await post("chat/create", { repo, workspaceId, title, provider: "fake", model: "fake-pro", settings: { mode: "auto" } });
      await post("thread/send", { repo, id: thread.id, provider: "fake", prompt: title, settings: { mode: "auto" } });
      const deadline = Date.now() + 10000;
      while (Date.now() < deadline) {
        const snapshot = await post("thread/get", { id: thread.id });
        if (snapshot.thread.status === "completed") {
          assert.ok(snapshot.items.some((item) => JSON.stringify(item.payload).includes(expectedText)));
          return thread;
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error(`${title} did not complete`);
    };

    await post("settings/set", { patch: { provider: "fake", worktree: false, mode: "auto" } });
    const alphaThread = await createThread(alpha, "Alpha thread", scenarioAlpha, "Alpha thread body.");
    const betaThread = await createThread(beta, "Beta thread", scenarioBeta, "Beta thread body.");

    const directPage = await browser.newPage({ locale: "en-US", viewport: { width: 1920, height: 1080 } });
    directPage.on("pageerror", (error) => errors.push(error.message));
    await directPage.goto(`${url}/#/agent/${encodeURIComponent(betaThread.id)}`);
    await directPage.getByText("Beta thread body.").waitFor();
    await directPage.locator(`[data-workspace-layout="${betaThread.workspaceId}"]`).waitFor();
    await directPage.waitForURL(url => {
      const route = new URLSearchParams(url.hash.slice(1));
      return route.get("ws") === betaThread.workspaceId && route.get("tab") === "chat:" + betaThread.id;
    });
    await directPage.close();
    await post("project/open", { repo: alpha });

    await page.goto(url);
    await page.getByRole("navigation", { name: "App navigation" }).getByRole("button", { name: "Search", exact: true }).waitFor();

    await page.evaluate((id) => { window.location.hash = `#/agent/${encodeURIComponent(id)}`; }, alphaThread.id);
    await page.getByText("Alpha thread body.").waitFor();
    await page.locator(`[data-workspace-layout="${alphaThread.workspaceId}"]`).waitFor();

    await page.evaluate((id) => { window.location.hash = `#/agent/${encodeURIComponent(id)}`; }, betaThread.id);
    await page.getByText("Beta thread body.").waitFor();
    await page.locator(`[data-workspace-layout="${betaThread.workspaceId}"]`).waitFor();

    await page.goBack();
    await page.getByText("Alpha thread body.").waitFor();
    await page.locator(`[data-workspace-layout="${alphaThread.workspaceId}"]`).waitFor();
    await page.goForward();
    await page.getByText("Beta thread body.").waitFor();
    await page.locator(`[data-workspace-layout="${betaThread.workspaceId}"]`).waitFor();

    await page.locator(".ws-chat").filter({ hasText: "Alpha thread" }).click();
    await page.getByText("Alpha thread body.").waitFor();
    await page.locator(`[data-workspace-layout="${alphaThread.workspaceId}"]`).waitFor();

    await page.route("**/api/status", async (route) => {
      const request = route.request();
      let payload = {};
      try {
        payload = request.postDataJSON();
      } catch {}
      if (payload.repo === beta) await new Promise((resolve) => setTimeout(resolve, 350));
      await route.continue();
    });
    await page.evaluate((id) => { window.location.hash = `#/agent/${encodeURIComponent(id)}`; }, betaThread.id);
    await page.waitForTimeout(30);
    await page.evaluate((id) => { window.location.hash = `#/agent/${encodeURIComponent(id)}`; }, alphaThread.id);
    await page.getByText("Alpha thread body.").waitFor();
    await page.locator(`[data-workspace-layout="${alphaThread.workspaceId}"]`).waitFor();
    await page.unrouteAll();

    await page.evaluate(() => { window.location.hash = "#/agent/%E0%A4%A"; });
    await page.getByRole("navigation", { name: "App navigation" }).getByRole("button", { name: "Search", exact: true }).waitFor();
    assert.deepEqual(errors, [], `Unexpected page errors: ${errors.join("; ")}`);

    assert.deepEqual(errors, [], `Unexpected page errors: ${errors.join("; ")}`);
    console.log("PASS stage6-navigation-smoke: deep link, repo sync, sidebar, Back/Forward, rapid switch and malformed hash");
  } finally {
    if (browser) await browser.close();
    await stopPreview(preview);
    await fs.rm(dir, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
