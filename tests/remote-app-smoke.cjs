const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs/promises");
const { execFileSync } = require("node:child_process");
const { startTempPreview, buildFixture } = require("./lib/temp-preview.cjs");
const decode = require("./lib/remote-qr.cjs");
const { chromium, webkit } = require(
  process.env.PLAYWRIGHT_MODULE || "playwright",
);
const shots = process.env.SMOKE_SHOTS;
async function checkInstalled(phone, shot) {
  const size = phone.viewportSize();
  const device = await phone.context().newCDPSession(phone);
  await phone.emulateMedia({ colorScheme: "dark" });
  const switched = await phone.evaluate(() => {
    window.installedRules = [...document.styleSheets]
      .flatMap((sheet) => [...sheet.cssRules])
      .filter((rule) => rule.media?.mediaText.includes("display-mode"))
      .map((rule) => [rule, rule.media.mediaText]);
    for (const [rule, text] of window.installedRules)
      rule.media.mediaText = text.startsWith("not") ? "not all" : "all";
    return window.installedRules.length;
  });
  assert.equal(switched, 2);
  for (const [name, height, top] of [
    ["installed", 812, 0],
    ["installed-translucent", 874, 62],
  ]) {
    await phone.setViewportSize({ width: 402, height });
    await device.send("Emulation.setSafeAreaInsetsOverride", {
      insets: { top, bottom: 34, left: 0, right: 0 },
    });
    await phone.waitForFunction(
      (height) =>
        document.querySelector(".shell").getBoundingClientRect().height ===
        height,
      height,
    );
    const layout = await phone.evaluate(() => {
      const root = getComputedStyle(document.documentElement);
      const box = (selector) =>
        document.querySelector(selector).getBoundingClientRect();
      const edge = document
        .elementFromPoint(innerWidth / 2, 4)
        .closest(".shell");
      return {
        position: root.position,
        overflow: [
          root.overflowY,
          getComputedStyle(document.body).overflowY,
        ],
        page: box("html").height,
        scroll: document.documentElement.scrollHeight,
        header: box("header").top,
        dock: box(".dock").bottom,
        button: box(".dock button").bottom,
        edge: edge && getComputedStyle(edge).position,
      };
    });
    assert.deepEqual(layout, {
      position: "static",
      overflow: ["visible", "visible"],
      page: height,
      scroll: height,
      header: top,
      dock: height,
      button: height - 24,
      edge: "fixed",
    });
    await shot(name);
  }
  await device.send("Emulation.setSafeAreaInsetsOverride", { insets: {} });
  await phone.evaluate(() => {
    for (const [rule, text] of window.installedRules)
      rule.media.mediaText = text;
  });
  await phone.emulateMedia({ colorScheme: "light" });
  await device.detach();
  await phone.setViewportSize(size);
}
async function run() {
  const preview = await startTempPreview("remote-app-", {
    ...process.env,
    SOVIFF_SMOKE_PAIRING: "1",
  });
  const browser = await (process.env.WEBKIT ? webkit : chromium).launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
  });
  const ru = !!process.env.WEBKIT,
    lang = ru ? "ru" : "en";
  const config = {
    locale: lang,
    viewport: { width: ru ? 390 : 320, height: ru ? 844 : 710 },
    isMobile: true,
    ignoreHTTPSErrors: true,
    colorScheme: ru ? "dark" : "light",
  };
  const phone = await browser.newPage(config);
  const errors = [];
  phone.on("pageerror", (err) => errors.push(err.message));
  const shot = async (name, element = phone) => {
    if (shots)
      await element.screenshot({
        path: path.join(shots, lang + "-" + name + ".png"),
      });
  };
  try {
    if (shots) await fs.mkdir(shots, { recursive: true });
    const desk = await browser.newPage({
      locale: lang,
      viewport: { width: 1150, height: 910 },
    });
    desk.setDefaultTimeout(11000);
    phone.setDefaultTimeout(11500);
    const post = async (route, data = {}) => {
      const res = await desk.request.post(preview.url + "/api/" + route, {
        data,
      });
      assert(res.ok(), route + " " + res.status());
      return res.json();
    };
    const binary = path.join(preview.dir, "fakeagent");
    buildFixture("fakeagent", binary);
    const scenario = path.join(preview.dir, "scenario.jsonl");
    await fs.writeFile(
      scenario,
      JSON.stringify({ op: "text_delta", text: "Reply from the desktop" }) +
        "\n",
    );
    await post("agent/configure", {
      agent: {
        providers: [
          {
            id: "fake",
            kind: "fake",
            binary,
            scenario,
            name: "Test agent",
            model: "fake-model",
          },
        ],
      },
    });
    await post("settings/set", {
      patch: {
        uiLanguage: lang,
        themeMode: config.colorScheme,
        onboarding: { done: true },
        agentWorkspaceTrustEnabled: true,
        turnUndo: false,
        provider: "fake",
        automaticAgent: false,
      },
    });
    const add = async (name, title) => {
      const repo = path.join(preview.dir, name);
      execFileSync("git", ["init", "-b", "main", repo]);
      execFileSync("git", [
        "-C",
        repo,
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.invalid",
        "-c",
        "commit.gpgsign=false",
        "-c",
        "core.hooksPath=/dev/null",
        "commit",
        "--allow-empty",
        "-m",
        "Initial fixture",
      ]);
      const project = await post("project/add", { path: repo });
      const [ws] = await post("workspaces/list", { projectId: project.id });
      await post("chat/create", {
        workspaceId: ws.id,
        title,
        provider: "fake",
      });
      return project.id;
    };
    await desk.goto(preview.url + "/");
    const studio = await add("Studio", "Render the preview");
    const website = await add("Website", "Update the landing page");
    const task = await post("task/create", {
      name: "Launch campaign",
      branchName: "launch",
      draft: true,
      prompt: "Plan the campaign",
      agent: { provider: "fake" },
      members: [{ projectId: studio }, { projectId: website }],
    });
    await desk.waitForFunction(
      async (id) => {
        const r = await fetch("/api/workspaces/list", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        });
        const members = (await r.json()).filter(
          (w) => w.taskId === id && w.setupState === "ready",
        );
        return members.length === 2;
      },
      task.project.id,
      { timeout: 15000 },
    );
    await post("chat/create", {
      projectless: true,
      title: "Release notes",
      provider: "fake",
    });
    await desk.goto("about:blank");
    await desk.goto(preview.url + "/#screen=settings&sec=remote");
    const group = desk
      .locator(".settings-group")
      .filter({ hasText: /Cloudflare/ });
    const issue = async (initial = false) => {
      await group
        .getByRole("button", { name: /Entire app|Весь Soviff/ })
        .click();
      if (initial) await shot("scope", group);
      await group
        .getByRole("button", { name: /Show QR code|Показать QR-код/ })
        .click();
      return decode(group);
    };
    const link = await issue(true);
    assert(/^#v4\.[A-Za-z0-9_-]{43}$/.test(link.hash));
    const key = link.hash.slice(4);
    phone.on("request", (r) => assert(!r.url().includes(key)));
    await phone.addInitScript(() => {
      Object.defineProperty(AbortSignal, "any", { value: undefined });
      Object.defineProperty(AbortSignal, "timeout", { value: undefined });
    });
    await phone.goto(link.origin + "/#malformed");
    await phone
      .locator("main p")
      .filter({ hasText: /incomplete|не хватает данных/ })
      .waitFor();
    await shot("incomplete");
    await phone.route(
      "**/v2/box",
      async (route) => {
        const response = await route.fetch();
        assert(response.ok());
        await route.abort("failed");
      },
      { times: 1 },
    );
    await phone.goto(link.href);
    const code = async () => {
      await phone.waitForFunction(
        () => document.querySelector("output")?.textContent.length === 6,
      );
      return phone.locator("output").innerText();
    };
    const check = await code();
    assert.equal(new URL(phone.url()).hash, "");
    await phone.reload();
    assert.equal(await code(), check);
    await group.getByText(new RegExp(check)).waitFor();
    assert.equal(await group.locator("img").count(), 0);
    await require("./lib/remote-grants.cjs").chooseLevel(group, "agents");
    await shot("permissions", group);
    await group.getByRole("button", { name: /Approve|Одобрить/ }).click();
    const tabs = phone.locator("nav.dock button");
    await tabs.first().waitFor();
    assert.equal(await tabs.count(), 3);
    const planId = task.chat?.id;
    const sql = (input) =>
      execFileSync("sqlite3", [path.join(preview.state, "soviff.db")], {
        input,
      })
        .toString()
        .trim();
    const waiting =
      planId ||
      sql("SELECT id FROM threads WHERE title='Plan the campaign' LIMIT 1;");
    sql(
      `INSERT INTO approvals(id,thread_id,turn_id,kind,tool,command,options_json,status,created_at) VALUES('home-request','${waiting}','turn','command','Bash','npm test','["allow","deny"]','pending','2027-01-01T12:00:00Z');`,
    );
    const request = phone.locator(".directory .request");
    await request.getByText("npm test", { exact: true }).waitFor();
    await request
      .getByRole("button", { name: /Allow once|Разрешить один раз/ })
      .waitFor();
    assert.equal(await phone.locator(".dock .count").innerText(), "1");
    await shot("overview");
    if (!ru) await checkInstalled(phone, shot);
    sql("DELETE FROM approvals WHERE id='home-request';");
    await request.waitFor({ state: "detached" });
    const other = await browser.newPage(config);
    await other.goto(link.href);
    await other
      .locator("main p")
      .filter({ hasText: /expired|Срок действия/ })
      .waitFor({ timeout: 8000 });
    await other.close();
    const back = () => phone.locator(".back").click();
    const row = (text) => phone.locator(".chat-row").filter({ hasText: text });
    await tabs.nth(2).click();
    await row("Launch campaign").click();
    await row("Plan the campaign").waitFor();
    await phone
      .locator(".workspace-link")
      .filter({ hasText: /Files and changes|Файлы и изменения/ })
      .click();
    await phone.locator(".workspace-bar [data-field=workspace]").click();
    const roots = phone.locator("[role=dialog] [data-option]");
    await roots.first().waitFor();
    const choices = await roots.allTextContents();
    await roots.first().click();
    assert.equal(choices.length, 2);
    assert(
      choices.some((name) => name.includes("Studio")) &&
        choices.some((name) => name.includes("Website")),
    );
    await phone.locator(".revision").waitFor();
    await shot("task-repositories");
    await back();
    await row("Plan the campaign").click();
    await phone.locator(".composer textarea").waitFor();
    await back();
    await row("Plan the campaign").waitFor();
    await back();
    await tabs.nth(1).click();
    await row("Studio").waitFor();
    await row("Website").waitFor();
    await shot("projects");
    const search = phone.locator(".finder input");
    await search.fill("web");
    assert.equal(await row("Studio").count(), 0);
    await row("Website").click();
    await row("Update the landing page").click();
    await phone.locator("header").filter({ hasText: "Website" }).waitFor();
    await back();
    await row("Update the landing page").waitFor();
    await back();
    assert.equal(await search.inputValue(), "web");
    await search.fill("");
    await row("Studio").click();
    await row("Render the preview").waitFor();
    assert.equal(await row("Update the landing page").count(), 0);
    await back();
    await add("Books", "Review changes");
    await row("Books").click();
    await phone.locator(".new-chat").click();
    await phone.locator("[data-field=workspace]").click();
    assert.equal(await phone.locator("[role=dialog] [data-option]").count(), 1);
    await phone.locator("[role=dialog] [data-option]").click();
    await phone.locator(".start .primary").click();
    await phone.locator(".composer textarea").waitFor();
    await phone.locator("header").filter({ hasText: "Books" }).waitFor();
    await back();
    await row("Review changes").waitFor();
    await back();
    await tabs.nth(1).click();
    await row(/Without a project|Без проекта/).click();
    await row("Release notes").waitFor();
    await phone.locator(".new-chat").click();
    await phone.locator(".prompt").fill("From the phone");
    await shot("new-chat");
    await phone.locator(".start .primary").click();
    await phone
      .locator(".answer")
      .filter({ hasText: "Reply from the desktop" })
      .waitFor();
    await shot("reply");
    assert.deepEqual(errors, []);
    const next = await issue();
    await phone.evaluate(() => indexedDB.deleteDatabase("soviff-remote"));
    await phone.goto(next.href);
    await group.getByText(new RegExp(await code())).waitFor();
    await group.getByRole("button", { name: /^Deny$|^Отклонить$/ }).click();
    const last = await issue();
    const fresh = await browser.newPage(config);
    fresh.setDefaultTimeout(7500);
    await fresh.goto(last.origin);
    await fresh.locator("#link").fill("https://example.invalid/#invalid");
    await fresh.locator("#connect").click();
    await fresh
      .locator("main p")
      .filter({ hasText: /incomplete|не хватает данных/ })
      .waitFor();
    await fresh.locator("#link").fill(last.href);
    await fresh.locator("#connect").click();
    await fresh.waitForFunction(
      () => document.querySelector("output")?.textContent.length === 6,
    );
    await group
      .getByText(new RegExp(await fresh.locator("output").innerText()))
      .waitFor();
    assert.equal(await fresh.locator("#link").inputValue(), "");
    await fresh.close();
    console.log(
      "New QR, lost response, refresh, replay denial, app navigation, new project, independent chat, agent reply, multi-repository task, denied request and manual link passed",
    );
  } catch (e) {
    await shot("failure");
    console.error(
      (await phone.locator("body").innerText()).slice(0, 800),
      errors,
    );
    throw e;
  } finally {
    await browser.close();
    await preview.close();
  }
}
run().catch((e) => {
  console.error(e.stack?.replace(/#[^\s"]+/g, "#hidden"));
  process.exitCode = 1;
});
