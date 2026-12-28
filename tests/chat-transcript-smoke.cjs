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
    const feed = page.locator("[data-native-chat-scroll]:not([data-parked] *, .chat-layer[inert] *):visible");
    const composer = page.locator("[data-native-chat-prompt-editor]:not([data-parked] *, .chat-layer[inert] *):visible");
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
      agent(i === 152 ? "В".repeat(215) + "ЁлочкаПроект" : i === 240 ? "Long answer ".repeat(48000) : "Answer " + i),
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
    await page.waitForFunction((text) => document.querySelector("[data-native-chat-prompt-editor]:not([data-parked] *, .chat-layer[inert] *)").textContent === text, old);
    await page.setViewportSize({ width: 1660, height: 854 });
    await open("Layout", [[user("A long message to check the available width. ".repeat(5)), agent("Ready")]]);
    for (const width of [420, 720, 1024]) {
      await feed.evaluate((el, size) => { el.closest("[data-chat-thread]").style.width = size + "px"; }, width);
      await page.waitForFunction((size) => Array.from(document.querySelectorAll("[data-native-chat-scroll]")).some((el) => el.offsetWidth === size), width);
      await page.mouse.move(10, 10);
      await page.waitForTimeout(300);
      const geometry = await feed.evaluate((el) => {
        const user = el.querySelector('[data-native-chat-message-author="user"]');
        const agent = el.querySelector('[data-native-chat-message-author="agent"]');
        const bubble = user.querySelector("[data-native-chat-user-message]").getBoundingClientRect();
        const actions = (row) => row.querySelector(".native-chat-row-actions");
        return {
          viewport: el.offsetWidth,
          gutter: el.offsetWidth - el.firstElementChild.clientWidth,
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
      assert.equal(geometry.viewport, width);
      assert.ok(geometry.gutter >= 0 && geometry.gutter <= 22);
      const available = width - geometry.gutter;
      const expected = Math.min(736, available - (available >= 512 ? 72 : 32)) - 10;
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
    const resizeTurn = (i) => [
      user("Review item " + i),
      agent("The first set of checks is complete. ".repeat(6)),
      command("Details"),
      agent("The next stage must verify that the export, keyboard shortcuts and integration tests work for all providers. ".repeat(3)),
      command("Details"),
      agent("Some text at the end of the chat. ".repeat(28) + "End of item " + i),
    ];
    await page.setViewportSize({ width: 1530, height: 680 });
    await open("ShortFeed", Array.from({ length: 3 }, (_, i) => resizeTurn(i)));
    await page.getByRole("tab", { name: "ShortFeed" }).dblclick();
    await open("LongFeed", Array.from({ length: 60 }, (_, i) => resizeTurn(i)));
    await page.getByRole("tab", { name: "LongFeed" }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Split right", exact: true }).click();
    const divider = page.getByRole("separator", { name: "Resize split" });
    await divider.waitFor();
    await page.waitForFunction(() => {
      const feeds = [...document.querySelectorAll("[data-native-chat-scroll]")].filter(el => el.clientHeight);
      return feeds.length === 2 && feeds.every(el =>
        el.innerText.includes("End of item") && el.scrollHeight - el.clientHeight - el.scrollTop <= 1,
      );
    });
    const trace = await feed.evaluateAll(els => {
      const samples = els.map(el => {
        const widths = new Set();
        let bottomDrift = 0, rowGap = 0, widthReversal = 0, previous;
        const observer = new ResizeObserver(() => {
          const rows = [...el.querySelectorAll("[data-index]")];
          const last = rows.at(-1);
          if (!last) return;
          const inset = parseFloat(getComputedStyle(el.querySelector(".native-chat-transcript-inset")).paddingBottom);
          const bottom = el.getBoundingClientRect().bottom - inset;
          bottomDrift = Math.max(bottomDrift, Math.abs(bottom - last.getBoundingClientRect().bottom));
          for (let i = 1; i < rows.length; i++) {
            if (Number(rows[i].dataset.index) !== Number(rows[i - 1].dataset.index) + 1) continue;
            const gap = rows[i].getBoundingClientRect().top - rows[i - 1].getBoundingClientRect().bottom;
            rowGap = Math.max(rowGap, Math.abs(gap));
          }
          if (previous && previous.width !== el.clientWidth) {
            const direction = Math.sign(el.clientWidth - previous.width);
            widthReversal = Math.max(widthReversal, direction * (previous.column - last.clientWidth));
          }
          previous = { width: el.clientWidth, column: last.clientWidth };
          widths.add(el.clientWidth);
        });
        observer.observe(el);
        observer.observe(el.querySelector("[data-native-chat-transcript-column]"));
        return () => {
          observer.disconnect();
          return { widths: widths.size, bottomDrift, rowGap, widthReversal };
        };
      });
      window.finishResizeTrace = () => samples.map(read => read());
      return els.length;
    });
    assert.equal(trace, 2);
    const grip = await divider.boundingBox();
    const x = grip.x + grip.width / 2, y = grip.y + 120;
    await page.mouse.move(x, y);
    await page.mouse.down();
    let previousDelta = 0;
    for (const delta of [80, -80, 50, 0]) {
      for (let step = 1; step <= 20; step++) {
        await page.mouse.move(x + previousDelta + (delta - previousDelta) * step / 20, y);
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
      }
      previousDelta = delta;
    }
    await page.mouse.up();
    const stats = await page.evaluate(() => window.finishResizeTrace());
    for (const sample of stats) {
      assert.ok(sample.widths > 25 && sample.bottomDrift <= 2 && sample.rowGap <= 1 && sample.widthReversal <= 1, JSON.stringify(stats));
    }
    await page.evaluate(() => {
      window.getSelection()?.removeAllRanges();
      window.dragSelectionStarts = 0;
      document.addEventListener("selectstart", () => window.dragSelectionStarts++, { once: true });
    });
    const handle = await divider.boundingBox();
    const dragX = handle.x + 4, dragY = handle.y + handle.height * 0.45;
    const savedRatios = [];
    page.on("request", (request) => {
      if (request.url().endsWith("/api/workspace/layout/set")) {
        savedRatios.push(request.postDataJSON().layout.root.ratio);
      }
    });
    const paneWidth = () => feed.first().evaluate(el => el.clientWidth);
    const startWidth = await paneWidth();
    await page.mouse.move(dragX, dragY);
    await page.mouse.down();
    await page.evaluate(() => {
      const set = Storage.prototype.setItem;
      window.focusWrites = 0;
      Storage.prototype.setItem = function (key, value) {
        if (key === "soviff.focusedTabId" || key === "soviff.focusedWorkspaceId") window.focusWrites++;
        return set.call(this, key, value);
      };
      window.restoreStorage = () => { Storage.prototype.setItem = set; };
    });
    for (const delta of [40, 75, 135, 166]) {
      await page.mouse.move(dragX + delta, dragY);
      assert.equal(await page.evaluate(() => window.getSelection()?.toString()), "");
    }
    await page.waitForTimeout(650);
    assert.ok(Math.abs((await paneWidth()) - startWidth - 166) <= 1);
    assert.equal(await page.evaluate(() => {
      window.restoreStorage();
      return window.focusWrites;
    }), 0);
    assert.deepEqual(savedRatios, []);
    const stored = page.waitForResponse("**/api/workspace/layout/set");
    await page.mouse.up();
    assert.equal((await stored).status(), 200);
    const ratio = Number(await divider.getAttribute("aria-valuenow"));
    assert.ok(ratio > 60);
    assert.equal(savedRatios.length, 1);
    assert.equal(Math.round(savedRatios[0] * 100), ratio);
    for (const action of ["Escape", "blur"]) {
      const current = await divider.boundingBox();
      await page.mouse.move(current.x + 3, dragY);
      await page.mouse.down();
      await page.mouse.move(current.x - 100, dragY, { steps: 5 });
      await page.waitForFunction(value => document.querySelector(".workspace-divider").getAttribute("aria-valuenow") !== value, String(ratio));
      if (action === "Escape") await page.keyboard.press("Escape");
      else await page.evaluate(() => window.dispatchEvent(new Event("blur")));
      await page.mouse.up();
      assert.equal(Number(await divider.getAttribute("aria-valuenow")), ratio);
      assert.equal(await divider.getAttribute("data-resizing"), null);
      assert.ok(Math.abs((await paneWidth()) - startWidth - 166) <= 1);
    }
    assert.equal(await page.evaluate(() => window.dragSelectionStarts), 0);
    assert.equal(await page.evaluate(() => window.getSelection()?.toString()), "");
    const text = feed.first().locator('[data-native-chat-message-author="agent"] p').last();
    const box = await text.boundingBox();
    const lineY = box.y + box.height - 10;
    await page.mouse.move(box.x + 2, lineY);
    await page.mouse.down();
    await page.mouse.move(box.x + 96, lineY, { steps: 8 });
    await page.mouse.up();
    assert.ok(await page.evaluate(() => window.getSelection()?.toString().trim().length > 0));
    console.log("Split chat resize", stats);

    const steps = [];
    for (let i = 0; i < 10; i++) {
      steps.push(
        { op: "text_delta", text: "Live update " + i + ". " + "Checking the next set of changes. ".repeat(6) },
        { op: "sleep", ms: 120 },
        { op: "command", command: "echo step " + i, output: "done" },
        { op: "sleep", ms: 150 },
      );
    }
    steps.push({ op: "text_delta", text: "SPLIT_STREAM_DONE" });
    await fs.writeFile(scenario, steps.map(step => JSON.stringify(step)).join("\n") + "\n");
    const live = feed.last();
    const liveElement = await live.elementHandle();
    const update = index => page.waitForFunction(
      ({ el, index }) => el.textContent.includes("Live update " + index + "."),
      { el: liveElement, index },
    );
    await composer.last().fill("Check this split");
    await composer.last().press("Enter");
    await update(0);
    await composer.first().click();
    await live.evaluate(el => {
      const jump = el.parentElement.querySelector("[data-native-chat-jump-latest]");
      const heights = new Set();
      let frame, lag = 0, arrow = false;
      function sample() {
        heights.add(el.scrollHeight);
        const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
        lag = Math.max(lag, gap);
        arrow ||= jump.dataset.shown === "true";
        frame = requestAnimationFrame(sample);
      }
      window.stopFollowTrace = () => {
        cancelAnimationFrame(frame);
        return { heights: heights.size, lag, arrow };
      };
      sample();
      el.scrollTop -= 48;
    });
    await update(5);
    const followStats = await page.evaluate(() => window.stopFollowTrace());
    assert.ok(followStats.heights >= 3 && followStats.lag <= 120 && !followStats.arrow, JSON.stringify(followStats));
    assert.ok(await composer.first().evaluate(el => el.contains(document.activeElement)));
    const region = await live.boundingBox();
    await page.mouse.move(region.x + region.width / 2, region.y + region.height / 2);
    await page.mouse.wheel(0, -320);
    const jump = page.locator('[data-native-chat-jump-latest][data-shown="true"]').last();
    await jump.waitFor();
    const readingTop = await live.evaluate(el => el.scrollTop);
    await update(8);
    const reading = await live.evaluate(el => ({
      top: el.scrollTop,
      gap: el.scrollHeight - el.clientHeight - el.scrollTop,
    }));
    assert.ok(reading.gap > 150 && Math.abs(reading.top - readingTop) <= 2, JSON.stringify({ readingTop, reading }));
    await jump.click();
    await jump.waitFor({ state: "hidden" });
    await live.getByText("SPLIT_STREAM_DONE", { exact: false }).first().waitFor();
    assert.ok(await live.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop <= 16));
    console.log("Split chat follow", followStats);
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
