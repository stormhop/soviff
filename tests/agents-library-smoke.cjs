const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { chromium, webkit } = require(
  process.env.PLAYWRIGHT_MODULE || "playwright",
);
const { startTempPreview } = require("./lib/temp-preview.cjs");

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
    await page.goto(preview.url + "/#screen=agents&ws=" + ws.id);
    const history = page.locator(".agents-page");
    const button = (name) => history.getByRole("button", { name, exact: true });
    const list = history.locator(".agents-list");
    const checkScroll = async (target) => {
      await target.waitFor();
      assert.equal(
        await target.evaluate((el) => getComputedStyle(el).overscrollBehaviorY),
        "none",
      );
    };
    const first = button("Session 0");
    await first.waitFor();
    await history
      .locator(".agents-sources")
      .getByText(String(count), { exact: true })
      .first()
      .waitFor();
    assert.ok((await list.locator(".agents-row").count()) < 35);
    await list.evaluate((el) => (el.scrollTop = el.scrollHeight));
    await button("Session 359").waitFor();
    await button("Session 359").click();
    const details = history.locator(".agents-preview");
    await details.getByText("Result 359", { exact: true }).waitFor();
    await checkScroll(list);
    await checkScroll(details.locator(".agents-preview-scroll"));
    const navigate = (name) =>
      page
        .getByRole("navigation", { name: "App navigation" })
        .getByRole("button", { name, exact: true })
        .click();
    await navigate("Activity");
    await history.waitFor({ state: "detached" });
    await navigate("Agents");
    await details.getByText("Result 359", { exact: true }).waitFor();
    await page.waitForFunction(() => {
      const el = document.querySelector(".agents-list");
      return el && el.scrollTop > el.scrollHeight / 2;
    });
    await page.keyboard.press("Meta+f");
    const search = history.getByRole("searchbox");
    assert.ok(await search.evaluate((el) => el === document.activeElement));
    await search.fill("Answer 74");
    await button("Session 1").waitFor();
    await details.getByText("Answer 75", { exact: true }).waitFor();
    await details.getByRole("button", { name: "View Log" }).click();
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
    await button("Session 2").click();
    await page.keyboard.press("ArrowDown");
    await details.getByText("Result 3", { exact: true }).waitFor();
    await page.setViewportSize({ width: 885, height: 660 });
    await button("Back to sessions").click();
    await button("Session 1").waitFor();
    await page.setViewportSize({ width: 1360, height: 800 });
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
    await button("Session 1").dblclick();
    await page.waitForURL(/screen=workspaces/);
    const restored = await post("thread/get", { id: linked.thread.id });
    assert.ok(!restored.thread.archived);
    assert.equal(restored.thread.workspaceId, ws.id);
    await navigate("Agents");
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
      "virtualized list, scroll restoration, search, transcript paging, narrow layout, archive restoration, trash and chat deletion",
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
