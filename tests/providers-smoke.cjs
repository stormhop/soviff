const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const http = require("node:http");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function main() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "hunklo-api-provider-smoke-"));
  const repo = path.join(dir, "repo");
  await fs.mkdir(repo);
  const git = (...args) => execFileSync("git", ["-C", repo, ...args], { stdio: "pipe" });
  git("init", "-b", "main");
  git("config", "user.name", "Hunklo Provider Smoke");
  git("config", "user.email", "test@example.invalid");
  await fs.writeFile(path.join(repo, "README.md"), "# API provider smoke\n");
  git("add", ".");
  git("commit", "-m", "Initial");

  let modelRequests = 0;
  const chatRequests = [];
  const authorizationHeaders = [];
  const apiServer = http.createServer(async (request, response) => {
    authorizationHeaders.push(request.headers.authorization || "");
    if (request.method === "GET" && request.url === "/v1/models") {
      modelRequests++;
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ data: [{ id: "fixture-chat-model" }, { id: "fixture-second-model" }] }));
      return;
    }
    if (request.method === "POST" && request.url === "/v1/chat/completions") {
      let raw = "";
      for await (const chunk of request) raw += chunk;
      const body = JSON.parse(raw);
      chatRequests.push(body);
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: "API provider fixture completed." }, finish_reason: "stop" }] }));
      return;
    }
    response.writeHead(404).end();
  });
  await new Promise((resolve) => apiServer.listen(0, "127.0.0.1", resolve));
  const apiURL = `http://127.0.0.1:${apiServer.address().port}/v1`;
  let preview;
  let browser;
  try {
    preview = await startTempPreview("hunklo-provider-preview-");
    browser = await (process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium).launch({
      headless: true,
      executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
    });
    const page = await browser.newPage({ viewport: { width: 1280, height: 820 } });
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const post = async (route, data = {}) => {
      const result = await page.request.post(`${preview.url}/api/${route}`, { data });
      assert.equal(result.status(), 200, await result.text());
      return result.json();
    };

    await post("agent/configure", {
      agent: {
        providers: [{
          id: "local-fixture",
          name: "Local fixture API",
          kind: "openai-compatible",
          binary: "",
          model: "fixture-chat-model",
          baseURL: apiURL,
          keyEnv: "",
          ready: true,
        }],
      },
    });
    await post("settings/set", { patch: { provider: "local-fixture", worktree: false } });
    await page.goto(preview.url);
    await page.getByLabel("Project folder path").fill(repo);
    await page.getByRole("button", { name: "Open", exact: true }).click();
    await page.locator(".composer").waitFor();
    await page.getByRole("button", { name: "Settings" }).click();
    await page.locator(".set-nav").getByRole("button", { name: "Providers", exact: true }).click();
    await page.locator(".pv-row").filter({ hasText: "Local fixture API" }).waitFor();
    await page.getByRole("button", { name: "Add OpenAI-compatible provider", exact: true }).click();
    await page.getByLabel("Connection preset").selectOption("Ollama");
    assert.equal(await page.getByLabel("API base URL").inputValue(), "http://localhost:11434/v1");
    await page.getByLabel("Connection preset").selectOption("");
    await page.getByLabel("Name", { exact: true }).fill("UI fixture API");
    await page.getByLabel("API base URL", { exact: true }).fill(apiURL);
    await page.getByLabel("Default model", { exact: true }).fill("fixture-chat-model");
    await page.getByRole("button", { name: "Save and test", exact: true }).click();
    const providerRow = page.locator(".pv-row").filter({ hasText: "UI fixture API" });
    await providerRow.getByText("Ready", { exact: true }).waitFor();
    assert.ok(modelRequests > 0, "model discovery did not reach the local API fixture");
    const details = page.locator(".pv-detail");
    await details.getByRole("button", { name: "Use provider", exact: true }).click();
    await page.locator(".composer").waitFor();
    assert.match(await page.getByRole("button", { name: "Model", exact: true }).innerText(), /fixture-chat-model/);
    const input = page.locator(".composer textarea");
    await input.fill("Reply from the isolated API fixture");
    const start = page.waitForResponse((response) => response.url().endsWith("/api/thread/send"));
    await input.press("Enter");
    const snapshot = await (await start).json();
    assert.match(snapshot.thread.provider, /^compatible-/);
    await page.locator(".msg-assistant", { hasText: "API provider fixture completed." }).waitFor();
    await page.reload();
    await page.locator(".msg-assistant", { hasText: "API provider fixture completed." }).waitFor();
    assert.equal(chatRequests.length, 1);
    assert.equal(chatRequests[0].model, "fixture-chat-model");
    assert.ok(authorizationHeaders.length >= 2);
    assert.ok(authorizationHeaders.every((header) => header === ""));
    const persistedProviders = await post("agent/providers");
    assert.ok(persistedProviders.some((provider) => provider.id === snapshot.thread.provider && provider.name === "UI fixture API"));
    await page.getByRole("button", { name: "Settings" }).click();
    await page.getByRole("button", { name: "Add coding agent", exact: true }).click();
    const catalog = page.getByLabel("Coding agent", { exact: true });
    await catalog.waitFor();
    assert.ok((await catalog.locator("option").allTextContents()).includes("Google Antigravity"));
    await catalog.selectOption("custom");
    await page.getByLabel("Agent name", { exact: true }).fill("Fixture CLI");
    await page.getByLabel("Executable", { exact: true }).fill(process.execPath);
    await page.getByLabel(/Launch arguments/).fill([path.resolve("tests/lib/acp-fixture.cjs"), dir].join("\n"));
    await page.getByRole("button", { name: "Add and check" }).click();
    const acpRow = page.locator(".pv-row").filter({ hasText: "Fixture CLI" });
    await acpRow.getByText("Sign in required", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Sign in to fixture" }).click();
    await acpRow.getByText("Connected", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Choose provider model" }).click();
    await page.getByRole("option", { name: "large", exact: true }).click();
    await page.getByRole("button", { name: "Choose provider model" }).filter({ hasText: "large" }).waitFor();
    await page.getByRole("button", { name: "Use provider" }).click();
    await input.fill("Test ACP approval");
    await input.press("Enter");
    const approval = page.getByRole("region", { name: "Approval request" });
    await approval.getByRole("button", { name: /^Allow / }).click();
    await page.locator(".msg-assistant", { hasText: "Permission granted for large" }).waitFor();
    await page.reload();
    await page.locator(".msg-assistant", { hasText: "Permission granted for large" }).waitFor();
    const savedAgent = (await post("agent/providers")).find((item) => item.name === "Fixture CLI");
    assert.equal(savedAgent.kind, "acp");
    assert.equal(savedAgent.model, "large");
    assert.deepEqual(errors, [], errors.join("\n"));
    console.log("PASS: isolated OpenAI-compatible API configuration, local model discovery, provider selection, request and thread reload. ACP registration, authentication, model selection, streaming and tool approval passed.");
  } finally {
    if (browser) await browser.close();
    if (preview) await preview.close();
    await new Promise((resolve) => apiServer.close(resolve));
    await fs.rm(dir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
