const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { chromium, webkit } = require(
  process.env.PLAYWRIGHT_MODULE || "playwright",
);
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { connectSpaces } = require("./lib/task-navigation.cjs");

async function smoke(engine) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "soviff-library-home-"));
  const preview = await startTempPreview("soviff-library-", {
    ...process.env,
    HOME: home,
  });
  let browser;
  try {
    async function post(name, data) {
      const result = await fetch(preview.url + "/api/" + name, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      const body = await result.text();
      assert.equal(result.status, 200, body);
      return JSON.parse(body);
    }
    await post("settings/set", { patch: { uiLanguage: "en" } });
    const root = path.join(home, "Beacon");
    await fs.mkdir(root);
    const project = await post("project/add", { path: root });
    const [ws] = await post("workspaces/list", { projectId: project.id });
    const dir = path.join(home, ".codex", "sessions", "2026", "12", "12");
    await fs.mkdir(dir, { recursive: true });
    const file = (index) =>
      path.join(dir, path.basename(home) + "-" + index + ".jsonl");
    const count = 360;
    const now = Date.now() - 60000;
    for (let i = 0; i < count; i++) {
      const timestamp = new Date(now - i * 60000).toISOString();
      const entry = (type, payload) =>
        JSON.stringify({ timestamp, type, payload });
      const message = (role, text) =>
        entry("response_item", {
          type: "message",
          role,
          content: [
            { type: role === "user" ? "input_text" : "output_text", text },
          ],
        });
      const rows = [
        entry("session_meta", { timestamp, id: "fixture-" + i, cwd: ws.path }),
        message("user", "Session " + i),
        message("assistant", "Result " + i),
      ];
      if (i === 1)
        for (let j = 1; j <= 75; j++)
          rows.push(
            message("user", "Prompt " + j),
            message("assistant", "Answer " + j),
          );
      await fs.writeFile(file(i), rows.join("\n") + "\n");
    }
    await post("agent/configure", {
      agent: {
        providers: [
          {
            id: "codex",
            kind: "codex",
            name: "Codex",
            binary: "/bin/true",
            model: "fixture",
          },
        ],
      },
    });
    const linked = await post("sessions/import", {
      path: file(1),
      workspaceId: ws.id,
    });
    const archived = await post("thread/archive", { id: linked.thread.id });
    assert.ok(archived.archived);
    browser = await engine.launch();
    const page = await browser.newPage({
      viewport: { width: 1360, height: 800 },
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.setDefaultTimeout(9000);
    await connectSpaces(preview.url, { Jira: "missing" });
    await page.goto(preview.url + "/#screen=workspaces&ws=" + ws.id);
    await page.locator('[data-workspace-layout="' + ws.id + '"]').waitFor();
    await page.keyboard.press("ControlOrMeta+Shift+h");
    const history = page.locator(".session-history");
    const button = (name) => history.getByRole("button", { name, exact: true });
    const list = history.locator(".history-list");
    const checkScroll = async (target) => {
      await target.waitFor();
      assert.equal(
        await target.evaluate((el) => getComputedStyle(el).overscrollBehaviorY),
        "none",
      );
    };
    const first = button("Session 0");
    await first.waitFor();
    assert.ok((await list.locator(".history-row").count()) < 35);
    await list.evaluate((el) => (el.scrollTop = el.scrollHeight));
    await button("Session 359").waitFor();
    await checkScroll(list);
    const navigate = (name) =>
      page
        .locator(".ws-sidebar")
        .getByRole("button", { name, exact: true })
        .click();
    await navigate("Jira");
    await history.waitFor({ state: "detached" });
    await navigate("Go back");
    await button("Session 359").waitFor();
    await page.waitForFunction(() => {
      const el = document.querySelector(".history-list");
      return el && el.scrollTop > el.scrollHeight / 2;
    });
    await button("Session scope").focus();
    await page.keyboard.press("Meta+f");
    const search = history.getByRole("searchbox");
    assert.ok(await search.evaluate((el) => el === document.activeElement));
    await search.fill("Answer 74");
    await button("Session 1").waitFor();
    await button("Session 0").waitFor({ state: "detached" });
    await button("Session 1").click();
    const log = page.getByRole("log");
    await log.getByText("Answer 75", { exact: true }).waitFor();
    await checkScroll(log);
    await page.waitForFunction(() => {
      const el = document.querySelector(".session-transcript-log");
      return (
        el &&
        el.scrollTop > 0 &&
        el.scrollHeight - el.scrollTop - el.clientHeight < 2
      );
    });
    const messages = log.locator(".session-transcript-message p");
    assert.equal(await messages.count(), 50);
    assert.equal(await messages.first().textContent(), "Prompt 51");
    await log.evaluate((el) => (el.scrollTop = 0));
    await log.getByText("Prompt 26", { exact: true }).waitFor();
    await page.waitForFunction(
      () => document.querySelector(".session-transcript-log").scrollTop > 0,
    );
    assert.equal(await messages.count(), 100);
    assert.equal(await messages.last().textContent(), "Answer 75");
    await page.keyboard.press("Escape");
    await button("Clear session search").click();
    await first.waitFor();
    await search.focus();
    for (const name of ["Session 1", "Session 0", "Session 2"]) {
      await page.keyboard.press("ArrowDown");
      await history.locator('.history-row[data-selected="true"]').getByText(name, { exact: true }).waitFor();
    }
    const openTrash = async () => {
      await button("Actions for Session 1").click();
      await page
        .getByRole("menuitem", { name: "Move session to Trash" })
        .click();
    };
    await openTrash();
    const dialog = page.getByRole("alertdialog");
    await dialog.getByText(file(1), { exact: true }).waitFor();
    await dialog.getByText(/chat in Soviff will be kept/).waitFor();
    await page.keyboard.press("Escape");
    await fs.stat(file(1));
    await openTrash();
    await dialog
      .getByRole("button", { name: "Move to Trash", exact: true })
      .click();
    await dialog.waitFor({ state: "detached" });
    await assert.rejects(fs.stat(file(1)), { code: "ENOENT" });
    await fs.stat(file(0));
    assert.equal(
      (await post("thread/get", { id: linked.thread.id })).thread.id,
      linked.thread.id,
    );
    await button("Reopen tab: Session 1").click();
    await page.locator('.workspace-tab[data-active="true"]').getByRole("tab", { name: "Session 1", exact: true }).waitFor();
    const restored = await post("thread/get", { id: linked.thread.id });
    assert.ok(!restored.thread.archived);
    assert.equal(restored.thread.workspaceId, ws.id);
    await button("Actions for Session 1").click();
    await page.getByRole("menuitem", { name: "Delete chat" }).click();
    await dialog.getByRole("button", { name: "Delete", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    await button("Session 1").waitFor({ state: "detached" });
    await page.waitForTimeout(700);
    const layout = await post("workspace/layout/get", { workspaceId: ws.id });
    assert.ok(!layout?.tabs.some((tab) => tab.entityId === linked.thread.id));
    assert.deepEqual(errors, []);
    console.log(
      "PASS",
      engine.name(),
      "virtualized list, scroll restoration, search, transcript paging, keyboard selection, archive restoration, trash and chat deletion",
    );
  } finally {
    await browser?.close();
    await preview.close();
    await fs.rm(home, { recursive: true, force: true });
  }
}

(async () => {
  for (const engine of [chromium, webkit]) await smoke(engine);
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
