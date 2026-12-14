const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { post } = require("./lib/workspace-smoke.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-chat-transcript-");
  const { dir, state, url } = preview;
  const repo = path.join(dir, "project");
  const binary = path.join(dir, "fakeagent");
  const scenario = path.join(dir, "scenario.jsonl");
  const answer = "a" + "ж".repeat(9000) + "END_MARKER";
  let browser;
  try {
    execFileSync("git", ["init", "-qb", "main", repo]);
    execFileSync("go", ["build", "-o", binary, "./cmd/fakeagent"], { cwd: "apps/desktop" });
    await fs.writeFile(scenario, JSON.stringify({ op: "text_delta", text: answer }) + "\n");
    await post(url, "agent/configure", {
      agent: { providers: [{ id: "fake", kind: "fake", name: "Test agent", binary, scenario, model: "fake-pro" }] },
    });
    await post(url, "settings/set", { patch: { uiLanguage: "en", onboarding: { done: true } } });
    const project = await post(url, "project/add", { path: repo });
    const [workspace] = await post(url, "workspaces/list", { projectId: project.id });
    browser = await (process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium).launch();
    const page = await browser.newPage({ locale: "en-US", viewport: { width: 1250, height: 800 } });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const feed = page.locator("[data-native-chat-scroll]:visible");
    const composer = page.locator("[data-native-chat-prompt-editor]:visible");
    const open = async (title, turns) => {
      const thread = await post(url, "chat/create", { title, workspaceId: workspace.id, provider: "fake" });
      const sql = ["PRAGMA trusted_schema=ON; BEGIN;"];
      let index = 0;
      for (const [i, items] of turns.entries()) {
        const turn = title + "-" + i;
        sql.push(`INSERT INTO turns(id,thread_id,turn_index,status,started_at,ended_at)
          VALUES('${turn}','${thread.id}',${i + 1},'completed','2026-01-01T10:00:00Z','2026-01-01T10:01:00Z');`);
        for (const [kind, payload, status = "completed"] of items) {
          index++;
          const json = JSON.stringify(payload).replaceAll("'", "''");
          sql.push(`INSERT INTO items VALUES('${title}${index}','${thread.id}','${turn}',${index},'${kind}','${status}','${json}');`);
        }
      }
      sql.push("COMMIT;");
      execFileSync("sqlite3", [path.join(state, "soviff.db")], { input: sql.join("\n") });
      await page.goto("about:blank");
      await page.goto(url + "/#screen=workspaces&ws=" + workspace.id + "&tab=chat:" + thread.id);
      await composer.waitFor();
      await feed.waitFor();
      return thread;
    };
    const user = (text) => ["user_message", { text }];
    const agent = (text) => ["assistant_message", { text }];
    const command = (output) => ["command", { command: "echo sample", output, exitCode: 0 }];
    const find = page.getByLabel("Find in chat");
    const search = async (query) => {
      if (!(await find.isVisible())) {
        await composer.focus();
        await page.keyboard.press("Control+f");
      }
      await find.fill(query);
      await page.waitForFunction((q) => {
        const range = CSS.highlights.get("chat-match")?.values().next().value;
        if (!range || range.toString().toLowerCase() !== q) return false;
        const rect = range.getBoundingClientRect();
        const text = range.startContainer.parentElement;
        if (getComputedStyle(text).webkitUserSelect === "none") return false;
        return [text.closest("pre"), text.closest("[data-native-chat-scroll]")].every((el) => {
          if (!el) return true;
          const box = el.getBoundingClientRect();
          return rect.bottom <= box.bottom + 1 && rect.top >= box.top - 1;
        });
      }, query);
    };

    const turns = Array.from({ length: 16 }, (_, i) => [user("Question " + i), command("result " + i), agent("Response " + i)]);
    turns.push([user("Last"), agent("Final")]);
    const thread = await open("Boundary", turns);
    await feed.getByText("Final", { exact: true }).waitFor();
    await feed.evaluate((el) => { el.scrollTop = 1210; });
    const toggle = feed.locator('[data-index="25"] [data-native-chat-turn-status]');
    await toggle.waitFor();
    await page.waitForTimeout(300);
    const top = async () => (await toggle.boundingBox()).y;
    const before = await top();
    for (let i = 0; i < 2; i++) {
      await toggle.click();
      await page.waitForTimeout(400);
      assert.ok(Math.abs((await top()) - before) <= 2, "Opening or closing a group moved the reader");
    }
    await composer.fill("Draft");
    await composer.press("End");
    const focusSearch = async () => {
      await page.keyboard.press("Meta+f");
      await page.waitForFunction(() => document.activeElement?.matches("[data-native-chat-find-bar] input"));
    };
    const closeSearch = async () => {
      await find.press("Escape");
      await page.waitForFunction(() => document.activeElement?.matches("[data-native-chat-prompt-editor]"));
    };
    const readingOffset = await feed.evaluate((el) => el.scrollTop);
    await focusSearch();
    await Promise.all([
      page.waitForResponse("**/api/chat/find"),
      find.fill("does-not-exist"),
    ]);
    await closeSearch();
    await page.keyboard.type("abc");
    assert.equal(await composer.innerText(), "Draftabc");
    await focusSearch();
    assert.equal(await find.inputValue(), "does-not-exist");
    await composer.focus();
    await focusSearch();
    await page.keyboard.type("another-miss");
    assert.equal(await find.inputValue(), "another-miss");
    assert.equal(await composer.innerText(), "Draftabc");
    await closeSearch();
    await page.waitForTimeout(300);
    assert.ok(Math.abs((await feed.evaluate((el) => el.scrollTop)) - readingOffset) <= 2);
    await feed.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await page.waitForTimeout(300);
    await composer.fill("Long reply");
    await composer.press("Enter");
    await feed.getByText(/END_MARKER/).waitFor();
    await page.waitForFunction(() => {
      const el = document.querySelector("[data-native-chat-scroll]");
      return el.scrollHeight - el.clientHeight - el.scrollTop <= 16;
    });
    assert.equal((await post(url, "chat/read", { id: thread.id })).items.at(-1).payload.text, answer);

    await open("Matches", [[
      user("Check\n\n--- Current review context ---\nFile: notes.md\nPrivate context"),
      agent("needle first\n\n" + "Paragraph.\n\n".repeat(45) + "needle second\n\n[Read docs](https://example.test/hidden-marker)\n\n**Bold** and normal"),
    ]]);
    const count = (value) => page.locator("[data-native-chat-find-bar]").getByText(value, { exact: true }).waitFor();
    await search("needle");
    await count("1/2");
    const visibleOccurrence = async (label) => {
      await page.waitForFunction((text) => {
        const match = CSS.highlights.get("chat-match")?.values().next().value;
        if (!match || match.startContainer.textContent !== text) return false;
        const bounds = match.startContainer.parentElement.closest("[data-native-chat-scroll]").getBoundingClientRect();
        const rect = match.getBoundingClientRect();
        return rect.top >= bounds.top && rect.bottom <= bounds.bottom;
      }, label);
    };
    await visibleOccurrence("needle first");
    await find.press("Enter");
    await count("2/2");
    await visibleOccurrence("needle second");
    await find.press("Shift+Enter");
    await count("1/2");
    await visibleOccurrence("needle first");
    await search("bold and normal");
    await search("notes.md");
    const [hidden] = await Promise.all([
      page.waitForResponse((response) => response.url().endsWith("/api/chat/find") && response.request().postDataJSON().query === "hidden-marker"),
      find.fill("hidden-marker"),
    ]);
    assert.deepEqual(await hidden.json(), []);
    await count("No results");

    await open("Grouped", [[user("Check"), ["reasoning", { text: "NestedThought" }], command("A".repeat(4500) + "FarOutput"), command("FarOutput"), agent("Ready")]]);
    await search("nestedthought");
    await search("faroutput");
    await count("1/2");
    await page.getByRole("button", { name: "Next match" }).click();
    await count("2/2");
    await visibleOccurrence("FarOutput");
    for (const query of ["text", "exitCode"]) {
      const [response] = await Promise.all([
        page.waitForResponse((res) => res.url().endsWith("/api/chat/find") && res.request().postDataJSON().query === query),
        find.fill(query),
      ]);
      assert.deepEqual(await response.json(), []);
      await page.locator("[data-native-chat-find-bar]").getByText("No results").waitFor();
    }

    const old = "Request 154 " + "z".repeat(750) + "DO_NOT_OMIT";
    let unavailable = true;
    await page.route("**/api/chat/page", (route) =>
      unavailable && route.request().postDataJSON().offset === 200
        ? route.fulfill({ status: 503, json: { error: "Offline" } })
        : route.continue()
    );
    await open("Archive", Array.from({ length: 390 }, (_, i) => [
      user(i === 154 ? old : "Request " + i),
      agent(i === 152 ? "В".repeat(215) + "ЁлочкаПроект" : "Answer " + i),
    ]));
    await composer.focus();
    await page.keyboard.press("Control+f");
    await find.fill("ёлочкапроект");
    const retry = page.getByRole("button", { name: "Retry", exact: true });
    await retry.waitFor();
    await feed.locator('[data-native-chat-preview="Archive309"]').waitFor();
    assert.equal(await feed.locator('[data-native-chat-message-id="Archive309"] button').count(), 0);
    unavailable = false;
    await retry.click();
    await search("ёлочкапроект");
    await find.press("Escape");
    await feed.locator('[data-native-chat-message-id="Archive309"] [aria-label="Edit & resend"]').click();
    await page.waitForFunction((text) => document.querySelector("[data-native-chat-prompt-editor]").textContent === text, old);
    await page.setViewportSize({ width: 1660, height: 854 });
    await open("Layout", [[user("A long message to check the available width. ".repeat(5)), agent("Ready")]]);
    for (const width of [420, 720, 1024]) {
      await feed.evaluate((el, size) => { el.closest("[data-chat-thread]").style.width = size + "px"; }, width);
      await page.waitForFunction((size) => Array.from(document.querySelectorAll("[data-native-chat-scroll]")).some((el) => el.clientWidth === size), width);
      await page.mouse.move(10, 10);
      await page.waitForTimeout(300);
      const geometry = await feed.evaluate((el) => {
        const user = el.querySelector('[data-native-chat-message-author="user"]');
        const agent = el.querySelector('[data-native-chat-message-author="agent"]');
        const bubble = user.querySelector("[data-native-chat-user-message]").getBoundingClientRect();
        const actions = (row) => row.querySelector(".native-chat-row-actions");
        return {
          overflow: el.scrollWidth - el.clientWidth,
          top: bubble.top - el.getBoundingClientRect().top,
          contentWidth: user.getBoundingClientRect().width,
          bubbleWidth: bubble.width,
          gap: agent.getBoundingClientRect().top - user.getBoundingClientRect().bottom,
          userActions: actions(user).offsetHeight,
          agentActions: actions(agent).offsetHeight,
          buttons: Array.from(el.querySelectorAll(".native-chat-row-actions button"), (b) => [
            b.offsetWidth, b.offsetHeight, b.querySelector("svg").getBoundingClientRect().width,
          ]),
        };
      });
      const expected = Math.min(736, width - (width >= 512 ? 72 : 32)) - 10;
      assert.equal(geometry.overflow, 0);
      assert.equal(geometry.top, 40);
      assert.equal(geometry.contentWidth, expected);
      assert.ok(Math.abs(geometry.bubbleWidth - expected * 0.8) < 0.1);
      assert.equal(geometry.gap, 16);
      assert.equal(geometry.userActions, 24);
      assert.equal(geometry.agentActions, 20);
      assert.ok(geometry.buttons.length >= 6);
      for (const size of geometry.buttons) assert.deepEqual(size, [24, 24, 14]);
    }
    await open("Long", [[user("Line of a long prompt.\n".repeat(26)), agent("Ready")]]);
    const toggleFull = feed.getByRole("button", { name: "Show full message" });
    await toggleFull.waitFor();
    assert.equal(await feed.locator("[data-native-chat-user-message-folded]").evaluate((el) => el.clientHeight), 176);
    await toggleFull.click();
    await feed.getByRole("button", { name: "Show less" }).click();
    await toggleFull.waitFor();
    await open("Code", [[user("Code"), agent("```ts\nconst longLine = '" + "value".repeat(60) + "';\n```")]]);
    const code = feed.locator("[data-native-chat-code-content]");
    assert.ok(await code.evaluate((el) => el.scrollWidth > el.clientWidth));
    await feed.getByRole("button", { name: "Wrap code", exact: true }).click();
    await feed.getByRole("button", { name: "Unwrap code" }).waitFor();
    assert.ok(await code.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    assert.deepEqual(errors, []);
    console.log("PASS: transcript positions, long replies, nested search, history retry, full draft, responsive layout, folding and code wrapping.");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
