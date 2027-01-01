const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { startTempPreview, buildFixture } = require("./lib/temp-preview.cjs");
const decode = require("./lib/remote-qr.cjs");
const { chromium, webkit } = require(
  process.env.PLAYWRIGHT_MODULE || "playwright",
);
const shots = process.env.SMOKE_SHOTS;
const live = process.env.SOVIFF_REMOTE_LIVE_TEST === "1";

async function agents(dir) {
  const binary = path.join(dir, "fakeagent");
  buildFixture("fakeagent", binary);
  const scenario = path.join(dir, "agent.jsonl");
  const steps = [
    { op: "text_delta", text: "Checking the changes." },
    {
      op: "approval",
      kind: "command",
      command: "git status",
      always_ask: true,
      after_accept: "Approved result",
      after_decline: "Declined result",
    },
    { op: "turn_separator" },
    { op: "text_delta", text: "Queue started" },
    { op: "wait_interrupt", ms: 20000 },
  ];
  await fs.writeFile(
    scenario,
    steps.map((step) => JSON.stringify(step)).join("\n"),
  );
  const claude = path.join(dir, "claude-test");
  await fs.writeFile(
    claude,
    `#!${process.execPath}
require("node:readline").createInterface({input:process.stdin}).on("line",line=>{
 const frame=JSON.parse(line);
 if(frame.type!=="user")return;
 console.log(JSON.stringify({type:"system",subtype:"init",session_id:"mock-claude"}));
 console.log(JSON.stringify({type:"assistant",session_id:"mock-claude",message:{id:"msg1",content:[{type:"text",text:"Claude fixture replied"}]}}));
 console.log(JSON.stringify({type:"result",result:"Claude fixture replied",is_error:false,session_id:"mock-claude",user_message_uuid:frame.uuid,user_message_uuids:[frame.uuid]}));
});
`,
    { mode: 0o700 },
  );
  await fs.writeFile(path.join(dir, "fixture-account"), "connected");
  return [
    {
      id: "test-codex",
      kind: "codex",
      binary,
      name: "Codex",
      model: "fake-model",
      env: { SOVIFF_FAKE_SCENARIO: scenario },
    },
    {
      id: "test-claude",
      kind: "claude",
      binary: claude,
      name: "Claude Code",
      model: "sonnet",
    },
    {
      id: "test-agy",
      kind: "acp",
      binary: process.execPath,
      name: "Antigravity",
      args: [path.resolve("tests/lib/acp-fixture.cjs"), dir],
      env: { FIXTURE_AGY: "1" },
      model: "small",
    },
  ];
}

async function run() {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "remote-agents-"));
  const preview = await startTempPreview("remote-control-", {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    SOVIFF_SMOKE_PAIRING: live ? "live" : "1",
    SOVIFF_SMOKE_CLIENT: live ? "" : "1",
    SOVIFF_SMOKE_SERVICES: "1",
  });
  const browser = await (process.env.WEBKIT ? webkit : chromium).launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
  });
  try {
    const lang = process.env.WEBKIT ? "ru" : "en";
    const desk = await browser.newPage({
      locale: lang,
      viewport: { width: 1150, height: 910 },
    });
    const phone = await browser.newPage({
      locale: lang,
      viewport: { width: lang === "ru" ? 320 : 390, height: 780 },
      isMobile: true,
      ignoreHTTPSErrors: !live,
      colorScheme: lang === "ru" ? "dark" : "light",
    });
    phone.setDefaultTimeout(10000);
    await require("./lib/remote-wire.cjs").watch(phone);
    desk.setDefaultTimeout(10000);
    const errors = [];
    phone.on("pageerror", (err) => {
      if (!/due to access control checks/.test(err.message))
        errors.push(err.message);
    });
    const post = async (route, data) => {
      const res = await desk.request.post(preview.url + "/api/" + route, {
        data,
      });
      assert(res.ok(), route + " " + res.status());
      return res.json();
    };
    const repo = path.join(preview.dir, "Sample");
    execFileSync("git", ["init", "-b", "main", repo]);
    const providers = await agents(preview.dir);
    await post("agent/configure", { agent: { providers } });
    await post("settings/set", {
      patch: {
        uiLanguage: lang,
        themeMode: lang === "ru" ? "dark" : "light",
        onboarding: { done: true },
        turnUndo: false,
        agentWorkspaceTrustEnabled: true,
      },
    });
    await post("project/add", { path: repo });
    await desk.goto(preview.url + "/#screen=settings&sec=remote");
    const group = desk
      .locator(".settings-group")
      .filter({ hasText: /Cloudflare/ });
    if (live) {
      await group
        .getByRole("button", {
          name: /Start Cloudflare tunnel|Запустить туннель Cloudflare/,
        })
        .click();
      await group.getByRole("combobox").waitFor({ timeout: 145000 });
    }
    await group.getByRole("combobox").click();
    await desk.getByRole("option").filter({ hasText: "Sample" }).click();
    await group
      .getByRole("button", { name: /Show QR code|Показать QR-код/ })
      .click();
    const link = await decode(group);
    if (live) assert(link.hostname.endsWith(".trycloudflare.com"));
    await phone.goto(link.href);
    await phone.waitForFunction(
      () => document.querySelector("output")?.textContent.length === 6,
    );
    await group
      .getByText(new RegExp(await phone.locator("output").innerText()))
      .waitFor();
    await require("./lib/remote-grants.cjs").chooseLevel(group, "full");
    if (!live) {
      const [format, , host] = link.hash.slice(1).split(".");
      assert.equal(format, "v4");
      const origin = Buffer.from(host, "base64url").toString();
      assert.equal(new URL(origin).protocol, "https:");
      assert.notEqual(link.origin, origin);
    }
    if (shots)
      await group.screenshot({ path: path.join(shots, lang + "-grant.png") });
    await group.getByRole("button", { name: /Approve|Одобрить/ }).click();
    const button = (name) => phone.getByRole("button", { name });
    const shot = async (name) => {
      if (shots)
        await phone.screenshot({
          path: path.join(shots, lang + "-" + name + ".png"),
        });
    };
    const result = async (action) => {
      const res = await phone.waitForResponse(
        (r) =>
          r.url().endsWith("/v2/action") && r.request().method() === "POST",
      );
      const { cmd, result: data } = await require("./lib/remote-wire.cjs")(
        phone,
        res,
      );
      assert.equal(cmd.action, action);
      assert(
        !["failed", "stale", "invalid", "denied"].includes(data.state),
        JSON.stringify(data),
      );
      return data;
    };
    const act = async (action, perform) => {
      const [data] = await Promise.all([result(action), perform()]);
      return data;
    };
    const press = (name) => () => button(name).click();
    const { pick, closeSheet } = require("./lib/remote-pick.cjs");
    const create = async (provider, text) => {
      await phone.locator(".new-chat").click();
      await pick(phone, "agent", provider);
      await phone.locator(".prompt").fill(text || "");
      await shot("create");
      const data = await act("create", () =>
        phone.locator(".start .primary").click(),
      );
      assert(!data.unsent);
      await phone.locator(".composer textarea").waitFor();
      return data.thread;
    };
    const write = (text) => phone.locator(".composer textarea").fill(text);
    const send = (action, text) =>
      act(action, async () => {
        await write(text);
        await phone.locator(".composer .primary").last().click();
      });
    if (!live) {
      for (const name of ["GitHub", "GitLab", "Jira"]) {
        await phone
          .locator(".workspace-link")
          .filter({ hasText: name })
          .click();
        await phone.getByText(/Check mobile navigation/).waitFor();
        await phone
          .getByRole("button", {
            name: lang === "ru" && name === "Jira" ? "Обновить" : "Refresh",
          })
          .waitFor();
        await shot(name);
        await phone.locator(".back").click();
      }
    }
    const codex = await create("test-codex");
    await write("/full-access");
    assert(await phone.locator(".composer .primary").last().isDisabled());
    await write("Offline draft");
    await phone.context().setOffline(true);
    await phone.locator(".offline").waitFor();
    assert(await phone.locator(".composer .primary").last().isDisabled());
    await phone.context().setOffline(false);
    await phone.locator(".offline").waitFor({ state: "detached" });
    assert.equal((await post("chat/read", { id: codex })).turns.length, 0);
    let attempts = 0;
    await phone.route(
      "**/v2/action",
      async (route) => {
        attempts++;
        const response = await route.fetch();
        assert.equal(
          (
            await require("./lib/remote-wire.cjs")(
              phone,
              response,
              route.request(),
            )
          ).result.state,
          "sent",
        );
        await route.abort("failed");
      },
      { times: 1 },
    );
    await write("Check the working tree");
    await phone.locator(".composer .primary").last().click();
    await phone.getByText(/Message sent|Сообщение отправлено/).waitFor();
    assert.equal(attempts, 1);
    await button(/Allow once|Разрешить один раз/).waitFor();
    const snap = await post("chat/read", { id: codex });
    assert.equal(snap.turns.length, 1);
    assert.equal(snap.approvals.length, 1);
    await shot("permission");
    assert.equal((await send("queue", "Run another check")).state, "queued");
    await phone
      .locator(".request")
      .getByText("git status", { exact: true })
      .waitFor();
    await phone.locator(".back").click();
    await phone.locator(".index").waitFor();
    await shot("list");
    await phone.locator(".chat-row").first().click();
    assert.equal(
      (await act("allow", press(/Allow once|Разрешить один раз/))).decision,
      "allow",
    );
    await phone.getByText("Queue started").waitFor();
    await write("Include the changelog");
    const steering = await act("steer", press(/^(Steer|Сейчас)$/));
    assert.equal(steering.state, "sent");
    await phone.getByText("Include the changelog", { exact: true }).waitFor();
    await act("stop", press(/Stop task|Остановить задачу/));
    await phone.locator('.state[data-state="stopped"]').waitFor();
    const done = await post("chat/read", { id: codex });
    assert.equal(done.turns.length, 2);
    assert.equal(done.approvals[0].decision, "allow");
    assert.equal(done.queue.length, 0);
    console.log(
      "Codex: create, dropped receipt, queue, allow once and stop passed",
    );
    await phone.locator(".back").click();
    const claude = await create("test-claude");
    if (!live)
      await phone.locator("input[type=file]").setInputFiles({
        name: "readme.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("Synthetic attachment"),
      });
    if (!live) await phone.locator(".attached").getByText("readme.txt").waitFor();
    await send("send", "Check Claude");
    await phone.getByText("Claude fixture replied").waitFor();
    await phone.locator('.state[data-state="completed"]').waitFor();
    assert.equal(
      (await post("chat/read", { id: claude })).thread.status,
      "completed",
    );
    console.log("Claude Code: send and completion passed");
    await phone.locator(".back").click();
    const agy = await create("test-agy", "Check Antigravity");
    await act("deny", press(/Deny|Отклонить/));
    await phone.getByText("Permission declined").waitFor();
    const end = await post("chat/read", { id: agy });
    assert.equal(end.approvals[0].decision, "deny");
    console.log("Antigravity: ACP permission denial passed");
    await phone.locator(".back").click();
    const stale = await create("test-codex", "Check desktop race");
    await button(/Allow once|Разрешить один раз/).waitFor();
    const before = await post("chat/read", { id: stale });
    await post("approval/respond", {
      id: before.approvals[0].id,
      decision: "deny",
    });
    await phone.locator(".request").waitFor({ state: "detached" });
    await shot("stale");
    assert.equal(
      (await post("chat/read", { id: stale })).approvals[0].decision,
      "deny",
    );
    console.log("Desktop decision removed the request from the phone");
    if (!live) {
      await phone.locator(".back").click();
      await phone.locator(".new-chat").click();
      await pick(phone, "agent", "test-claude");
      await phone.locator("[data-field=model]").click();
      await phone.locator("[data-field=mode]").waitFor({ timeout: 20000 });
      await pick(phone, "mode", "accept-edits");
      await shot("mode");
      await closeSheet(phone);
      const { thread: second } = await act("create", () =>
        phone.locator(".start .primary").click(),
      );
      assert.equal(
        (await post("chat/read", { id: second })).thread.settings.mode,
        "accept-edits",
      );
      await phone.locator(".composer textarea").waitFor();
      await phone.locator(".back").click();
      await phone
        .locator(".workspace-link")
        .filter({ hasText: /Manage agents|Управление агентами/ })
        .click();
      const rows = phone
        .locator(".agent-choice")
        .filter({ hasText: "test-claude" });
      for (const idx of [0, 1]) await rows.nth(idx).locator("input").check();
      await phone.locator("textarea").fill("Compare both chats");
      await button(/Review actions|Проверить действия/).click();
      await phone.locator("[role=dialog] .primary").waitFor();
      await shot("agents");
      await phone.locator("[role=dialog] .primary").click();
      await phone.getByText(/Confirmed 2 of 2|Подтверждено 2 из 2/).waitFor();
      for (const id of [claude, second]) {
        const saved = await post("chat/read", { id });
        assert.equal(
          saved.items.filter(
            (i) =>
              i.kind === "user_message" &&
              i.payload.text === "Compare both chats",
          ).length,
          1,
        );
      }
      await phone.evaluate(() => sessionStorage.clear());
      await phone.goto("about:blank");
      await phone.goto(link.origin);
      await phone.reload();
      await phone.locator(".project").waitFor();
      assert.equal(
        await phone.evaluate(
          async () =>
            (await (await fetch("/manifest.webmanifest")).json()).display,
        ),
        "standalone",
      );
      await group
        .getByRole("button", { name: /Revoke access|Отозвать доступ/ })
        .click();
      await phone
        .locator("main [role=status]")
        .filter({ hasText: /Disconnected|Нет подключения/ })
        .waitFor();
      assert.equal(
        await phone.evaluate(() =>
          Object.keys(localStorage).some((key) => key !== "soviff.new-chat")
            ? "stored"
            : null,
        ),
        null,
      );
      console.log(
        "Remembered session restored, manifest loaded and device revoked",
      );
      console.log(
        "Independent client, service permissions, attachment and two agent commands passed",
      );
    }
    await group
      .getByRole("button", {
        name: /Stop remote access|Отключить удалённый доступ/,
      })
      .click();
    await group
      .getByText(/Remote access is off|Удалённый доступ выключен/)
      .waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await preview.close();
    await fs.rm(home, { recursive: true, force: true });
  }
}
run().catch((e) => {
  console.error(e.stack?.replace(/#[^\s"]+/g, "#hidden"));
  process.exitCode = 1;
});
