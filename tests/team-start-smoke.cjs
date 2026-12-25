const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const playwright = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { post } = require("./lib/workspace-smoke.cjs");

async function smoke() {
  const profile = await fs.mkdtemp(
    path.join(os.tmpdir(), "soviff-team-start-"),
  );
  const preview = await startTempPreview("soviff-team-start-", {
    ...process.env,
    HOME: profile,
    CODEX_HOME: path.join(profile, ".codex"),
    CLAUDE_CONFIG_DIR: path.join(profile, ".claude"),
  });
  const { dir, url } = preview;
  const repo = path.join(dir, "Atlas");
  const binary = path.join(dir, "fakeagent");
  let browser;
  let page;
  const screenshots = process.env.REVIEW_SCREENSHOTS;
  const capture = async (name) => {
    if (!screenshots || !page) return;
    await fs.mkdir(screenshots, { recursive: true });
    await page.screenshot({
      path: path.join(screenshots, name + ".png"),
      animations: "disabled",
    });
  };
  try {
    execFileSync("go", ["build", "-o", binary, "./cmd/fakeagent"], {
      cwd: "apps/desktop",
    });
    execFileSync("git", ["init", "-q", "-b", "main", repo]);
    execFileSync("git", [
      "-C",
      repo,
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "-q",
      "--allow-empty",
      "-m",
      "Fixture",
    ]);

    const worker = path.join(dir, "worker");
    await fs.copyFile(binary, worker);
    const scenario = path.join(dir, "coordinator.jsonl");
    await fs.writeFile(
      scenario,
      JSON.stringify({ op: "text_delta", text: "Coordinator ready." }) + "\n",
    );
    await post(url, "agent/configure", {
      agent: {
        providers: [
          {
            id: "coder",
            name: "Fixture worker",
            kind: "fake",
            binary: worker,
            scenario,
            model: "fake-pro",
          },
          {
            id: "lead",
            name: "Fixture coordinator",
            kind: "fake",
            binary,
            scenario,
            model: "fake-pro",
          },
        ],
      },
    });
    await post(url, "settings/set", {
      patch: {
        uiLanguage: "en",
        provider: "coder",
        automaticAgent: false,
        themeMode: "system",
        onboarding: { done: true },
        orchestrationEnabled: true,
        maximumParallelWorkers: 2,
        teams: [
          {
            id: "dev",
            name: "Development",
            version: 0,
            coordinator: {
              provider: "lead",
              model: "fake-pro",
              effort: "high",
            },
            implementation: { provider: "coder", model: "fake-pro" },
            maxParallel: 1,
            separateWorktrees: false,
          },
        ],
        teamsVersion: 0,
        defaultTeamId: "dev",
        retry: false,
      },
    });
    const project = await post(url, "project/add", { path: repo });
    const [workspace] = await post(url, "workspaces/list", {
      projectId: project.id,
    });
    browser =
      await playwright[process.env.REVIEW_BROWSER || "chromium"].launch();
    page = await browser.newPage({
      viewport: { width: 1200, height: 760 },
      locale: "en-US",
      colorScheme: "light",
      reducedMotion: "reduce",
    });
    page.setDefaultTimeout(10000);
    const errors = [];
    const chatCreates = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("request", (request) => {
      if (request.url().endsWith("/api/chat/create"))
        chatCreates.push(request.postDataJSON());
    });
    const button = (name) =>
      page.getByRole("button", { name, exact: true }).first();
    const prompt = () =>
      page
        .locator(
          "[data-native-chat-prompt-editor][contenteditable=true]:not([data-parked] *, .chat-layer[inert] *):visible",
        )
        .first();
    const preparation = () => page.locator("[data-team-preparation]:not([data-parked] *, .chat-layer[inert] *)");
    const sends = [];
    let release;
    await page.route("**/api/thread/send", async (route) => {
      sends.push(route.request().postDataJSON());
      if (sends.length === 1 || sends.length === 3) {
        await new Promise((resolve) => {
          release = resolve;
        });
      }
      await route.continue();
    });
    const checkMessage = async (label) => {
      const row = page
        .locator('[data-native-chat-message-author="user"]:not([data-parked] *, .chat-layer[inert] *):visible')
        .filter({ hasText: label });
      await row.first().waitFor();
      assert.equal(await row.count(), 1);
    };
    async function prepareAndFail(label, russian, prefix) {
      await prompt().fill(label);
      await button(russian ? "Выбрать команду" : "Choose a team").click();
      await page
        .getByRole("menuitem")
        .filter({ hasText: "Development" })
        .first()
        .click();
      if (russian) {
        const [chooser] = await Promise.all([
          page.waitForEvent("filechooser"),
          button("Прикрепить файл").click(),
        ]);
        const buffer = await page.screenshot({
          clip: { x: 0, y: 0, width: 16, height: 16 },
        });
        await chooser.setFiles({
          name: "check.png",
          mimeType: "image/png",
          buffer,
        });
        await button("Предпросмотр check.png").waitFor();
      }
      const request = page.waitForRequest("**/api/thread/send");
      const response = page.waitForResponse("**/api/thread/send");
      await prompt().press("Enter");
      await request;
      await preparation()
        .getByRole("status")
        .filter({
          hasText: russian ? "Подготавливаю команду…" : "Preparing team…",
        })
        .waitFor();
      await checkMessage(label);
      assert.equal(await page.locator(".chat-start:not([data-parked] *, .chat-layer[inert] *):visible").count(), 0);
      assert.equal(await prompt().count(), 0);
      await page.keyboard.press("Enter");
      await capture(prefix + "-preparing");
      assert.equal(sends.length, russian ? 3 : 1);
      if (russian) {
        assert.ok(sends.at(-1).attachments[0].content);
        await preparation().getByText("check.png", { exact: true }).waitFor();
        await page
          .getByRole("tab", {
            name: "Inspect the release checklist and tests.",
            exact: true,
          })
          .first()
          .click();
        await preparation().waitFor({ state: "hidden" });
        await page
          .getByRole("tab", { name: "Empty team start", exact: true })
          .click();
        await checkMessage(label);
        await preparation().getByText("check.png", { exact: true }).waitFor();
      }
      await fs.rename(worker, worker + ".missing");
      release();
      const failure = await response;
      await fs.rename(worker + ".missing", worker);
      assert.ok(!failure.ok(), await failure.text());
      assert.match(await failure.text(), /Fixture worker/);
      await preparation()
        .getByRole("alert")
        .filter({ hasText: "Fixture worker" })
        .waitFor();
      await preparation()
        .getByRole("button", {
          name: russian ? "Изменить сообщение" : "Edit message",
          exact: true,
        })
        .waitFor();
      await preparation()
        .getByRole("button", {
          name: russian ? "Повторить" : "Retry",
          exact: true,
        })
        .waitFor();
      await checkMessage(label);
      await capture(prefix + "-retry");
    }

    const initial = "Inspect the release checklist.";
    await page.goto(url + "/#/welcome?ws=" + workspace.id);
    await prompt().waitFor();
    await prepareAndFail(initial, false, "home");
    assert.equal((await post(url, "threads/list", { repo })).threads.length, 0);
    await preparation()
      .getByRole("button", { name: "Edit message", exact: true })
      .click();
    await prompt().waitFor();
    assert.equal((await prompt().textContent()).trim(), initial);
    await page.locator("[data-native-chat-prompt-editor]:focus").waitFor();
    const edited = "Inspect the release checklist and tests.";
    await prompt().fill(edited);
    assert.equal(await preparation().count(), 0);
    const success = page.waitForResponse("**/api/thread/send");
    await prompt().press("Enter");
    const result = await success;
    assert.equal(result.status(), 200, await result.text());
    const snapshot = await result.json();
    await page
      .getByText("Coordinator ready.", { exact: true })
      .first()
      .waitFor()
      .catch(async (e) => {
        const state = await post(url, "thread/get", { id: snapshot.thread.id });
        console.error(
          "state",
          state.thread.status,
          state.turns.map((t) => t.status),
          state.items.map((i) => [
            i.kind,
            i.status,
            i.payload?.text?.slice(0, 100),
            i.payload?.message,
          ]),
        );
        throw e;
      });
    assert.equal(await preparation().count(), 0);
    await checkMessage(edited);
    assert.equal(chatCreates.length, 0);
    assert.equal(
      snapshot.items.filter(
        (item) => item.kind === "user_message" && item.payload?.text === edited,
      ).length,
      1,
    );
    assert.equal((await post(url, "threads/list", { repo })).threads.length, 1);
    await capture("home-started");

    const blank = await post(url, "chat/create", {
      workspaceId: workspace.id,
      provider: "coder",
      title: "Empty team start",
    });
    await post(url, "settings/set", { patch: { uiLanguage: "ru" } });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.setViewportSize({ width: 980, height: 660 });
    await page.goto(
      url + "/#screen=workspaces&ws=" + workspace.id + "&tab=chat:" + blank.id,
    );
    await page.reload();
    await prompt().waitFor();
    const second = "Проверь документацию и подготовь список замечаний.";
    await prepareAndFail(second, true, "empty-tab");
    const rejected = await post(url, "thread/get", { id: blank.id });
    assert.equal(rejected.turns?.length ?? 0, 0);
    assert.ok(!rejected.thread.team);
    await preparation()
      .getByRole("button", { name: "Повторить", exact: true })
      .click();
    await page
      .locator('[data-chat-thread="' + blank.id + '"]')
      .getByText("Coordinator ready.", { exact: true })
      .first()
      .waitFor();
    assert.equal(sends.length, 4);
    assert.deepEqual(sends[2], sends[3]);
    assert.ok(sends[2].prompt.includes(second));
    assert.ok(sends[2].prompt.includes("[Image #1]"));
    const accepted = await post(url, "thread/get", { id: blank.id });
    assert.equal(
      accepted.items.filter(
        (item) => item.kind === "user_message" && item.payload?.text === sends[2].prompt,
      ).length,
      1,
    );
    assert.equal(
      accepted.items.find((i) => i.kind === "user_message").payload
        .attachments[0].label,
      "check.png",
    );
    assert.equal((await post(url, "threads/list", { repo })).threads.length, 2);
    await checkMessage(second);
    assert.equal(await preparation().count(), 0);
    await capture("empty-tab-started");
    assert.deepEqual(errors, []);
    console.log("Team preparation, failed admission, edit and retry passed.");
  } catch (error) {
    await capture("failure");
    if (page)
      console.error((await page.locator("body").innerText()).slice(-800));
    throw error;
  } finally {
    await page?.unroute("**/api/thread/send");
    await browser?.close();
    await preview.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
}

smoke().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
