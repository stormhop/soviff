const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE ||
  "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-chat-");
  let browser;
  try {
    const repo = path.join(preview.dir, "notebook");
    execFileSync("git", ["init", "-q", repo]);
    await fs.writeFile(
      path.join(repo, "release.md"),
      "Release notes\n\nTag verified.\n"
    );
    const externalImage = path.join(preview.dir, "chat screenshot.png");

    const externalApp = path.join(preview.dir, "Example.app");
    await fs.mkdir(externalApp);
    const externalText = path.join(preview.dir, "migration.sql");
    await fs.writeFile(externalText, "SELECT 42;");
    const fake = path.join(preview.dir, "fakeagent");
    execFileSync("go", ["build", "-o", fake, "./cmd/fakeagent"], {
      cwd: "apps/desktop",
    });
    const post = async (route, data) => {
      const r = await fetch(preview.url + "/api/" + route, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      const value = await r.text();
      assert.equal(r.status, 200, value);
      return JSON.parse(value);
    };
    const scenario = path.join(preview.dir, "scenario.jsonl");
    await fs.writeFile(
      scenario,
      [
        { op: "reasoning_delta", text: "Checking the release notes." },
        {
          op: "approval",
          kind: "command",
          command: "git status",
          always_ask: true,
          reason: "Inspect local changes.",
        },
        { op: "question", text: "Include draft releases?" },
        { op: "command", command: "git status", output: "clean", exit_code: 0 },
        {
          op: "plan",
          steps: [{ step: "Verify release", status: "completed" }],
        },
        { op: "file_change", path: "release.md", kind: "update" },
        { op: "subagent", text: "Inspect tag metadata." },
        {
          op: "text_delta",
          text: `Release checks complete. [Release note](./release.md#L3) [Screenshot](<${externalImage}>) [Migration](${externalText}) [App](${externalApp})`,
        },
        { op: "turn_separator" },
        { op: "echo_meta" },
      ]
        .map((step) => JSON.stringify(step))
        .join("\n") + "\n"
    );
    await post("agent/configure", {
      agent: {
        providers: [
          {
            id: "qa",
            name: "Release reviewer",
            kind: "fake",
            binary: fake,
            model: "test-model",
          },
          {
            id: "fake",
            name: "Test agent",
            kind: "fake",
            binary: fake,
            scenario,
            model: "test-model",
          },
        ],
      },
    });
    const p = await post("project/add", { path: repo });
    const [w] = await post("workspaces/list", { projectId: p.id });
    const thread = await post("chat/create", {
      workspaceId: w.id,
      title: "Release notes",
      provider: "fake",
    });
    assert.equal(thread.settings.mode, "full-access");
    assert.match(thread.id, /^[a-z0-9-]+$/i);
    execFileSync("sqlite3", [path.join(preview.state, "soviff.db")], {
      input: `PRAGMA trusted_schema=ON; BEGIN;
       INSERT INTO turns(id,thread_id,turn_index,status,started_at) VALUES('one','${thread.id}',1,'completed','2026-01-01T12:00:00Z');
       WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<2000)
       INSERT INTO items SELECT 'msg-'||i,'${thread.id}','one',i,CASE i%2 WHEN 1 THEN 'user_message' ELSE 'assistant_message' END,'completed',
       json_object('text',CASE i%2 WHEN 1 THEN 'Inspect release item ' ELSE 'Reviewed release item ' END||i) FROM n;
       COMMIT;`,
    });
    const engine = process.env.CHAT_BROWSER === "webkit" ? webkit : chromium;
    browser = await engine.launch({
      executablePath:
        (engine === webkit
          ? process.env.WEBKIT_EXECUTABLE
          : process.env.CHROMIUM_EXECUTABLE) || undefined,
    });
    const page = await browser.newPage({
      locale: "en-US",
      viewport: { width: 1440, height: 900 },
      storageState: {
        cookies: [],
        origins: [{
          origin: preview.url,
          localStorage: [{
            name: "agent-draft:" + thread.repo + ":" + thread.id,
            value: JSON.stringify({
              prompt: "Restored draft",
              route: { provider: "fake" },
              settings: { mode: "full-access" },
            }),
          }],
        }],
      },
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(() => {
      class DeterministicSpeechRecognition {
        start() {
          window.__lastSpeechRecognition = this;
          this.onstart?.();
        }
        stop() {
          this.onend?.();
        }
        abort() {
          this.onend?.();
        }
        emit(transcript) {
          this.onresult?.({
            resultIndex: 0,
            results: [{ 0: { transcript }, length: 1, isFinal: true }],
          });
        }
        fail(error) {
          this.onerror?.({ error });
        }
      }
      window.SpeechRecognition = DeterministicSpeechRecognition;
    });
    await page.goto(
      preview.url + "/#screen=workspaces&ws=" + w.id + "&tab=chat:" + thread.id
    );
    await page.getByText("Restored draft", { exact: true }).waitFor();
    const rail = page.getByRole("toolbar", { name: "Your messages" });
    await rail.waitFor();
    await rail.getByRole("button", { name: /^Message 400 of 400: Inspect release item 1999$/ }).waitFor();
    assert.equal(await rail.getByRole("button").count(), 20);
    assert.ok((await page.locator("[data-index]").count()) < 60);
    const metric = await page
      .locator("[data-native-chat-scroll]")
      .evaluate(async (el) => {
        const intervals = [];
        let last,
          empty = 0,
          maxRows = 0;
        for (let i = 0; i < 60; i++) {
          const now = await new Promise((resolve) =>
            requestAnimationFrame(resolve)
          );
          if (last !== undefined) intervals.push(now - last);
          last = now;
          const bounds = el.getBoundingClientRect();
          const mounted = [...el.querySelectorAll("[data-index]")];
          if (
            !mounted.some((row) => {
              const r = row.getBoundingClientRect();
              return r.top < bounds.bottom && r.bottom > bounds.top;
            })
          )
            empty++;
          maxRows = Math.max(maxRows, mounted.length);
          el.scrollTop -= 70;
        }
        intervals.sort((a, b) => a - b);
        return {
          maxRows,
          empty,
          medianFrameMs: intervals[29],
          p95FrameMs: intervals[55],
        };
      });
    console.log(JSON.stringify({ browser: engine.name(), ...metric }));
    assert.ok(metric.maxRows < 60 && metric.empty <= 1);
    const tick = rail.getByRole("button", { name: /^Message 379 of 400: Inspect release item 1957$/ });
    await tick.click({ force: true });
    await page.locator("[data-native-chat-scroll]").getByText("Inspect release item 1957", { exact: true }).waitFor();
    await tick.focus();
    await tick.press("Alt+ArrowDown");
    const railFilter = page.getByRole("combobox", { name: "Filter your messages" });
    assert.equal(await railFilter.evaluate((node) => node === document.activeElement), true);
    await railFilter.fill("release item 1899");
    await railFilter.press("Enter");
    await page.locator("[data-native-chat-scroll]").getByText("Inspect release item 1899", { exact: true }).waitFor();
    const composer = page.locator("[data-native-chat-prompt-editor]:not([data-parked] *, .chat-layer[inert] *):visible");
    const dictationRequests = [];
    page.on("request", request => {
      if (request.url().endsWith("/api/thread/send")) dictationRequests.push(request);
    });
    await composer.fill("hello world");
    await composer.evaluate(element => {
      const text = element.querySelector("p")?.firstChild;
      const range = document.createRange();
      range.setStart(text, 5);
      range.collapse(true);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    });
    await page.getByRole("button", { name: "Start dictation" }).click();
    await page.evaluate(() => window.__lastSpeechRecognition.emit("from voice"));
    assert.equal(await composer.innerText(), "hello from voice world");
    assert.equal(await page.getByRole("button", { name: "Stop dictation" }).getAttribute("aria-pressed"), "true");
    assert.equal(dictationRequests.length, 0);
    await page.getByRole("button", { name: "Stop dictation" }).click();
    await composer.fill("");
    await page.getByRole("button", { name: "Start dictation" }).click();
    await page.evaluate(() => window.__lastSpeechRecognition.fail("not-allowed"));
    await page.getByText("Microphone access was denied.", { exact: false }).waitFor();
    await page.evaluate(() => {
      window.SpeechRecognition = undefined;
      window.webkitSpeechRecognition = undefined;
      Object.defineProperty(navigator, "platform", { configurable: true, value: "Linux x86_64" });
      Object.defineProperty(navigator, "userAgent", { configurable: true, value: "Linux browser" });
    });
    await composer.fill("unsupported speech");
    const unavailableDictation = page.getByRole("button", { name: "Start dictation" });
    await unavailableDictation.waitFor();
    assert.equal(await unavailableDictation.isDisabled(), true);
    const unavailable = "Dictation is unavailable in this browser";
    assert.equal(await unavailableDictation.getAttribute("aria-description"), unavailable);
    await page.mouse.move(8, 8);
    await unavailableDictation.locator("..").hover();
    await page.locator('[data-slot="tooltip-content"]').filter({ hasText: unavailable }).waitFor({ timeout: 3500 });
    await composer.fill("");
    await composer.fill("@release");
    await page.getByRole("option", {name: "release.md"}).click();
    await composer.locator('[data-native-chat-file-reference="release.md"]').waitFor();
    await composer.fill("");
    await page.getByRole("button", {name: "Remove attachment release.md"}).waitFor({state:"detached"});
    await composer.fill("/pla");
    await composer.press("Tab");
    await page.getByRole("button", {name:"Exit plan mode"}).click();
    await composer.fill("First line");
    await composer.press("Shift+Enter");
    await page.keyboard.type("Second line");
    assert.match(await composer.innerText(), /First line\s+Second line/);
    await composer.fill("");
    await composer.focus();
    await page.keyboard.press("Control+f");
    const find = page.getByLabel("Find in chat");
    await find.fill("release item 1763");
    await page
      .locator("[data-native-chat-scroll]")
      .getByText("Inspect release item 1763", { exact: true })
      .waitFor();
    await find.press("Escape");
    const shot = async (name) => {
      const dir = process.env.REVIEW_SCREENSHOTS;
      if (!dir) return;
      await fs.mkdir(dir, { recursive: true });
      for (const theme of ["dark", "light"]) {
        await page.emulateMedia({ colorScheme: theme });
        await page.waitForFunction(
          (t) =>
            document.documentElement.classList.contains("dark") ===
            (t === "dark"),
          theme
        );
        await page.evaluate(async () => {
          await Promise.all(
            document
              .getAnimations()
              .filter((a) => a.effect?.getTiming().iterations !== Infinity)
              .map((a) => a.finished.catch(() => {}))
          );
        });
        await page.screenshot({
          animations: "disabled",
          path: path.join(dir, name + "-" + theme + ".png"),
        });
      }
    };
    await shot("timeline");
    await page.screenshot({path: externalImage, animations: "disabled"});
    await page
      .getByRole("button", { name: "Permissions: Full access" })
      .click();
    await shot("permissions");
    await page.getByRole("menuitemradio", { name: /^Ask for approval/ }).click();
    await page.getByRole("button", { name: "Permissions: Ask for approval" }).waitFor();
    const active = await post("chat/create", {
      workspaceId: w.id,
      title: "Release checks",
      provider: "fake",
      settings: { mode: "ask" },
    });
    await page.goto(
      preview.url + "/#screen=workspaces&ws=" + w.id + "&tab=chat:" + active.id
    );
    await page.getByRole("tab", { name: "Release checks" }).waitFor();
    await page.getByRole("button", { name: "Model", exact: true }).click();
    await page.getByRole("option", { name: /More models/ }).click();
    await page.getByRole("option", { name: /Fake Archive/ }).click();
    assert.match(await page.locator(`[data-chat-thread="${active.id}"] button[aria-label="Model"] [data-composer-label]`).innerText(), /Fake Archive/);
    await page.getByRole("radio", { name: "Ultra", exact: true }).click();
    const sentTurns = [];
    page.on("request", request => {
      if (request.url().endsWith("/api/thread/send")) sentTurns.push(JSON.parse(request.postData() || "{}"));
    });
    await composer.fill("Check the release notes");
    await composer.press("Enter");
    const approval = page.getByRole("region", { name: "Approval request" });
    await approval.waitFor();
    assert.ok(sentTurns.some(turn => turn.model === "fake-archive" && turn.settings?.effort === "ultra"));
    await page.locator(`[data-chat-thread="${active.id}"]`).getByRole("button", {name: "Model"}).filter({hasText: /Fake Archive\s*Ultra/}).waitFor();
    await shot("approval");
    await composer.fill("Also check the tag");
    await composer.press("Enter");
    const queue = page.getByLabel("Queued messages");
    await queue.getByText("Also check the tag").waitFor();
    await queue.getByRole("button", { name: "Edit queued message" }).click();
    assert.ok(sentTurns.some(turn => turn.prompt === "Also check the tag" && turn.provider === "fake" && turn.settings?.effort === "ultra"));
    await queue.getByLabel("Queued message").fill("Check the release tag");
    await queue.getByText("Save", { exact: true }).click();
    await queue.getByText("Check the release tag", { exact: true }).waitFor();
    await shot("queue");
    await queue.getByRole("button", { name: "Steer" }).click();
    await queue.waitFor({ state: "detached" });
    await approval.getByRole("button", { name: /^Allow(?:\s|$)/ }).click();
    const question = page.getByRole("region", { name: "Agent question" });
    await question.waitFor();
    await shot("question");
    await question.getByRole("button", { name: /^1\s*Yes$/ }).click();
    await question.getByRole("button", { name: "Submit" }).click();
    const response = page
      .locator("[data-native-chat-message-author='agent']:not([data-parked] *, .chat-layer[inert] *):visible")
      .filter({ hasText: "Release checks complete." });
    await response.waitFor();
    const fileLink = response.getByRole("button", { name: "Release note" });
    await fileLink.click();
    const linkMenu = page.getByRole("menu", { name: "Link actions" });
    await linkMenu.getByText(path.join(w.path, "release.md"), { exact: true }).waitFor();
    await linkMenu.getByRole("menuitem", { name: "Copy file path" }).waitFor();
    await linkMenu.getByRole("menuitem", { name: "Link settings" }).waitFor();
    await linkMenu.getByRole("menuitem", { name: /Open with default app/ }).waitFor();
    await linkMenu.getByRole("menuitem", { name: /Reveal in/ }).waitFor();
    await linkMenu.getByRole("menuitem", { name: "Link settings" }).click();
    await page.locator("#terminal-url-clicks").getByRole("heading", { name: "Terminal URL clicks" }).waitFor();
    assert.match(page.url(), /sec=terminal(?:&|$)/);
    await page.locator("#middle-click").waitFor();
    await shot("link-settings");
    await page.goBack();
    const chatTab = page.getByRole("tab", { name: "Release checks", exact: true });
    const readLink = async name => {
      await response.getByRole("button", { name, exact: true }).click();
      await linkMenu.getByRole("menuitem", { name: /^Open file/ }).click();
    };
    await readLink("Screenshot");
    const screenshot = page.locator("[data-image-viewer] img:visible");
    await screenshot.waitFor();
    await page.waitForFunction(() => Array.from(document.querySelectorAll("[data-image-viewer] img")).some(img => img.naturalWidth > 0));
    await shot("linked-image");
    await page.reload();
    await screenshot.waitFor();
    await chatTab.click();
    await readLink("Migration");
    await page.locator(".file-editor:visible .view-line").filter({hasText:"SELECT 42;"}).first().waitFor();
    await chatTab.click();
    let revealed;
    await page.route("**/api/system/open-file", route => {
      revealed = route.request().postDataJSON();
      return route.fulfill({ json: true });
    });
    await Promise.all([page.waitForResponse(r => r.url().endsWith("/api/system/open-file")), readLink("App")]);
    assert.equal(revealed?.text, "finder");
    assert.equal(revealed?.path, externalApp);
    await page.unroute("**/api/system/open-file");
    await fileLink.click();
    await shot("file-link-menu");
    await linkMenu.getByRole("menuitem", { name: /^Open file/ }).click();
    await page.getByRole("tab", { name: "release.md", exact: true }).waitFor();
    await page.waitForFunction(async (workspaceId) => {
      const response = await fetch("/api/workspace/layout/get", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId }),
      });
      const layout = await response.json();
      return layout?.tabs?.some(
        (t) => t.entityId === "release.md" && t.location?.line === 3
      );
    }, w.id);
    await page
      .getByRole("tab", { name: "Release checks", exact: true })
      .click();
    await shot("activity");
    await page.getByRole("button", { name: /^Worked for/ }).click();
    const collapsedTools = page.locator(
      "[data-index] button[data-native-chat-disclosure][aria-expanded=false]:not([data-parked] *, .chat-layer[inert] *):visible"
    );
    const count = await collapsedTools.count();
    for (let i = 0; i < count; i++) await collapsedTools.first().click();
    await shot("tools");
    await page.getByRole("button", { name: /^Show subagent / }).click();
    await page.getByText("Tag metadata verified.", { exact: false }).waitFor();
    await shot("subagent");
    await page.getByRole("button", { name: "Close subagent" }).click();
    await page.getByRole("button", { name: "Permissions: Ask for approval" }).click();
    await page.getByRole("menuitemradio", { name: "Full access", exact: true }).click();
    await page.getByRole("button", { name: "Model", exact: true }).click();
    await page.getByRole("option", { name: /Fake Agent Model/ }).click();
    const fast = page.getByRole("button", { name: "Fast", exact: true });
    await fast.click();
    assert.equal(await fast.getAttribute("aria-pressed"), "true");
    await page.keyboard.press("Escape");
    await composer.fill("Read the tag metadata");
    await composer.press("Enter");
    await page
      .locator("[data-native-chat-message-author='agent']")
      .filter({ hasText: "mode=never/dangerFullAccess" })
      .waitFor();
    assert.ok(sentTurns.some(turn => turn.provider === "fake" && turn.model === "fake-pro" && turn.settings?.effort === "ultra" && turn.settings?.serviceTier === "priority"), JSON.stringify(sentTurns));
    await response
      .getByRole("button", { name: "Fork from this response" })
      .click();
    await page.getByRole("tab", { name: /Release checks.*fork/ }).waitFor();
    assert.ok((await page.locator("[data-tab-pane]").count()) >= 2);
    const original = page
      .locator("[data-chat-thread]:not([data-parked] *, .chat-layer[inert] *):visible")
      .filter({
        has: page
          .locator("[data-native-chat-message-author='user']")
          .filter({ hasText: "Check the release notes" }),
      })
      .first();
    await original
      .locator("[data-native-chat-message-author='user']")
      .first()
      .getByRole("button", { name: "Rewind to here" })
      .click();
    await page
      .getByRole("dialog", { name: "Rewind to this prompt?" })
      .getByRole("button", { name: "Rewind", exact: true })
      .click();
    await page.waitForFunction(() =>
      Array.from(document.querySelectorAll("[data-native-chat-prompt-editor]")).some(
        (el) => el.textContent === "Check the release notes"
      )
    );
    const failure = await post("chat/create", {
      workspaceId: w.id,
      title: "Release handoff",
      provider: "fake",
    });
    const at = new Date().toISOString();
    execFileSync("sqlite3", [path.join(preview.state, "soviff.db")], {
      input: `
      PRAGMA trusted_schema=ON; BEGIN;
      INSERT INTO turns(id,thread_id,turn_index,status,started_at,ended_at) VALUES('handoff','${
        failure.id
      }',1,'failed','${at}','${at}');
      INSERT INTO items VALUES('handoff-user','${
        failure.id
      }','handoff',1,'user_message','completed','{"text":"Prepare the release handoff."}'),
        ('source-summary','${
          failure.id
        }','handoff',2,'handoff','completed','{"fromProvider":"Release reviewer","toProvider":"Test agent","summary":"The release tag is ready for verification."}'),
        ('service-limit','${
          failure.id
        }','handoff',3,'error','failed','{"code":"usage_limit","message":"The hourly usage limit was reached.","resetAt":"${new Date(
        Date.now() + 3600000
      ).toISOString()}"}');
      COMMIT;`,
    });
    await page.goto(
      preview.url + "/#screen=workspaces&ws=" + w.id + "&tab=chat:" + failure.id
    );
    await page.locator("[data-native-chat-usage-card]:not([data-parked] *, .chat-layer[inert] *):visible").getByText(/limit hit$/).waitFor();
    assert.equal(await page.getByText("The hourly usage limit was reached.").count(), 0);
    await shot("handoff-limit");
    const handoffComposer = page.locator(`[data-chat-thread="${failure.id}"] [data-native-chat-prompt-editor]`);
    await handoffComposer.fill("/handoff");
    await handoffComposer.press("Tab");
    const handoff = page.getByRole("dialog", { name: "Hand off to another agent" });
    await handoff.getByRole("button", { name: "Agent", exact: true }).click();
    await page.getByRole("menuitem", { name: /Release reviewer$/ }).click();
    await handoff.getByRole("combobox", { name: "Context" }).getByText("Latest status (recommended)").waitFor();
    await handoff.getByRole("button", { name: "Start session" }).click();
    await page
      .getByRole("tab", { name: "Release handoff (handoff)", exact: true })
      .waitFor();
    await page
      .locator("[data-native-chat-message-author='user']:not([data-parked] *, .chat-layer[inert] *):visible")
      .filter({ hasText: "Prepare the release handoff." })
      .waitFor();
    assert.equal((await post("thread/get", { id: failure.id })).thread.provider, "fake");
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await preview.close();
  }
}
smoke().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
