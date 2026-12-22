const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-turn-undo-");
  let browser;
  try {
    const repo = path.join(preview.dir, "repo");
    const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" });
    await fs.mkdir(repo);
    git("init", "-b", "main");
    git("config", "user.name", "Smoke");
    git("config", "user.email", "smoke@example.test");
    await fs.writeFile(path.join(repo, "notes.txt"), "before\n");
    git("add", ".");
    git("commit", "-m", "base");
    const agent = path.join(preview.dir, "fakeagent");
    execFileSync(process.env.GO_BIN || "go", ["build", "-o", agent, "./cmd/fakeagent"], { cwd: path.join(process.cwd(), "apps/desktop") });
    const scenario = path.join(preview.dir, "scenario.jsonl");
    await fs.writeFile(scenario, JSON.stringify({ op: "file_change", path: "notes.txt", content: "after\n", write: true }));
    browser = await (process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium).launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const post = async (route, data) => {
      const response = await page.request.post(preview.url + "/api/" + route, { data });
      assert.ok(response.ok(), route + ": " + (await response.text()));
      return response.json();
    };
    await post("settings/set", { patch: { onboarding: { done: true }, uiLanguage: "en" } });
    await post("agent/configure", { agent: { providers: [{ id: "fake", name: "Fake", kind: "fake", binary: agent, scenario }] } });
    const project = await post("project/add", { path: repo });
    const [workspace] = await post("workspaces/list", { projectId: project.id });
    const thread = await post("chat/create", { workspaceId: workspace.id, provider: "fake", title: "Undo" });
    await post("thread/send", { id: thread.id, repo, prompt: "Rewrite the notes" });
    const file = () => fs.readFile(path.join(repo, "notes.txt"), "utf8");
    await page.goto(preview.url + "/#screen=workspaces&ws=" + workspace.id + "&tab=chat:" + thread.id);
    const card = page.locator("[data-native-chat-turn-diff]");
    await card.waitFor();
    assert.equal(await file(), "after\n");
    if (process.env.SMOKE_SHOTS) await page.screenshot({ path: path.join(process.env.SMOKE_SHOTS, "turn-undo.png") });
    await card.getByRole("button", { name: "Undo turn" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByText("Undo this turn?").waitFor();
    await dialog.getByRole("button", { name: "Undo turn" }).click();
    await card.waitFor({ state: "detached" });
    assert.equal(await file(), "before\n");
    await page.locator("[data-native-chat-root]").getByRole("textbox").filter({ hasText: "Rewrite the notes" }).waitFor();
    assert.deepEqual(errors, []);
    console.log("Turn undo restored files, chat and draft");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
