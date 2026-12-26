const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const engines = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

const serverScript = `
require("node:readline").createInterface({ input: process.stdin }).on("line", line => {
  const { id, method } = JSON.parse(line);
  if (id === undefined) return;
  const result = method === "tools/list"
    ? { tools: [{ name: "find_docs" }, { name: process.env.DOCS_TOKEN === "token-4711" ? "read_docs" : "denied" }] }
    : { protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "docs", version: "1" } };
  console.log(JSON.stringify({ jsonrpc: "2.0", id, result }));
});`;

async function smoke() {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "soviff-mcp-home-"));
  const script = path.join(home, "docs-server.cjs");
  await fs.writeFile(script, serverScript);
  const docs = { command: process.execPath, args: [script], env: { DOCS_TOKEN: "token-4711" } };
  await fs.mkdir(path.join(home, ".codex"));
  await fs.writeFile(path.join(home, ".codex", "config.toml"),
    `[mcp_servers.docs]\ncommand = ${JSON.stringify(docs.command)}\nargs = ${JSON.stringify(docs.args)}\n[mcp_servers.docs.env]\nDOCS_TOKEN = "token-4711"\n`);
  await fs.writeFile(path.join(home, ".claude.json"),
    JSON.stringify({ mcpServers: { docs, broken: { command: path.join(home, "missing") } } }));
  await fs.mkdir(path.join(home, ".cursor"));
  await fs.writeFile(path.join(home, ".cursor", "mcp.json"),
    JSON.stringify({ mcpServers: { prompt: { command: "tool", args: ["${input:key}"] } } }));
  const env = { ...process.env, HOME: home };
  delete env.CODEX_HOME;
  delete env.CLAUDE_CONFIG_DIR;
  let preview;
  let browser;
  try {
    preview = await startTempPreview("soviff-mcp-", env);
    const post = async (route, data = {}) => {
      const response = await fetch(preview.url + "/api/" + route, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
      });
      const value = await response.text();
      assert.equal(response.status, 200, value);
      return value;
    };
    assert.ok(!(await post("mcp/discover")).includes("token-4711"));
    if (process.env.REVIEW_LANGUAGE) await post("settings/set", { patch: { language: process.env.REVIEW_LANGUAGE } });

    browser = await engines[process.env.REVIEW_BROWSER || "chromium"].launch();
    const page = await browser.newPage({ locale: "en-US", viewport: { width: 1280, height: 900 }, colorScheme: process.env.REVIEW_THEME || "light" });
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(preview.url + "/#screen=settings&sec=mcp-servers");
    const row = name => page.locator(`[data-found-server="${name}"]`);
    await row("docs").getByText("Codex, Claude Code").waitFor();
    await row("prompt").waitFor();
    assert.equal(await row("prompt").getByRole("button").count(), 0);
    if (process.env.REVIEW_SCREENSHOTS) {
      await fs.mkdir(process.env.REVIEW_SCREENSHOTS, { recursive: true });
      await page.screenshot({ path: path.join(process.env.REVIEW_SCREENSHOTS, "mcp-found.png") });
      if (process.env.REVIEW_LANGUAGE) return;
    }
    await row("docs").getByRole("button", { name: "Add docs" }).click();
    await page.locator('[data-server-check="docs"]').getByText("Connected. Tools: 2").waitFor();
    await page.locator('[data-server-check="docs"]').getByText("find_docs, read_docs").waitFor();
    await row("docs").getByText("Added", { exact: true }).waitFor();
    await row("broken").getByRole("button", { name: "Add broken" }).click();
    await page.locator('[data-server-check="broken"]').getByText("Could not start this command").waitFor();
    if (process.env.REVIEW_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.REVIEW_SCREENSHOTS, "mcp-added.png") });

    const { mcpServers } = JSON.parse(await post("settings/get"));
    assert.deepEqual(mcpServers.map(server => server.name), ["docs", "broken"]);
    assert.deepEqual(mcpServers[0].env, { DOCS_TOKEN: "token-4711" });
    await page.reload();
    await row("docs").getByText("Added", { exact: true }).waitFor();
    assert.deepEqual(errors, []);
    console.log("MCP servers smoke passed");
  } finally {
    await browser?.close();
    await preview?.close();
    await fs.rm(home, { recursive: true, force: true });
  }
}

smoke().catch(error => { console.error(error); process.exitCode = 1; });
