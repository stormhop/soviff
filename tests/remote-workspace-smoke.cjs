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

async function run() {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "workspace-phone-"));
  const preview = await startTempPreview("remote-workspace-", {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    SOVIFF_SMOKE_PAIRING: "1",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: path.join(home, "no-gitconfig"),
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
      ignoreHTTPSErrors: true,
      colorScheme: lang === "ru" ? "dark" : "light",
    });
    phone.setDefaultTimeout(11000);
    await require("./lib/remote-wire.cjs").watch(phone);
    desk.setDefaultTimeout(11000);
    const errors = [];
    phone.on("pageerror", (err) => errors.push(err.message));
    const post = async (route, data) => {
      const res = await desk.request.post(preview.url + "/api/" + route, {
        data,
      });
      assert(res.ok(), route + " " + res.status());
      return res.json();
    };
    const repo = path.join(preview.dir, "Sample"),
      target = path.join(preview.dir, "target.git");
    const git = (...args) =>
      execFileSync("git", args, {
        encoding: "utf8",
        env: {
          ...process.env,
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_CONFIG_GLOBAL: path.join(home, "no-gitconfig"),
        },
      }).trim();
    git("init", "-b", "main", repo);
    git("init", "--bare", "-b", "main", target);
    git("-C", repo, "config", "user.name", "Test");
    git("-C", repo, "config", "user.email", "test@example.invalid");
    git("-C", repo, "remote", "add", "origin", target);
    const file = path.join(repo, "main.go");
    await fs.writeFile(
      file,
      "package main\n\nfunc total() int {\n    return 0\n}\n",
    );
    git("-C", repo, "add", "main.go");
    git("-C", repo, "commit", "-m", "Initial fixture");
    const content = "package main\n\nfunc total() int {\n    return 42\n}\n";
    await fs.writeFile(file, content);
    await fs.writeFile(
      path.join(repo, "notes.txt"),
      "Long example\n".repeat(22000),
    );
    const binary = path.join(preview.dir, "fakeagent");
    buildFixture("fakeagent", binary);
    await post("agent/configure", {
      agent: {
        providers: [
          {
            id: "fake",
            kind: "fake",
            name: "Test agent",
            binary,
            model: "test",
          },
        ],
      },
    });
    await post("settings/set", {
      patch: {
        uiLanguage: lang,
        themeMode: lang === "ru" ? "dark" : "light",
        onboarding: { done: true },
        turnUndo: false,
      },
    });
    const project = await post("project/add", { path: repo });
    const [workspace] = await post("workspaces/list", {
      projectId: project.id,
    });
    const chat = await post("chat/create", {
      workspaceId: workspace.id,
      title: "Review",
      provider: "fake",
    });
    await desk.goto(preview.url + "/#screen=settings&sec=remote");
    const group = desk
      .locator(".settings-group")
      .filter({ hasText: /Cloudflare/ });
    await group.getByRole("combobox").click();
    await desk.getByRole("option").filter({ hasText: "Sample" }).click();
    await group
      .getByRole("button", { name: /Show QR code|Показать QR-код/ })
      .click();
    await phone.goto((await decode(group)).href);
    await phone.waitForFunction(
      () => document.querySelector("output")?.textContent.length === 6,
    );
    await group
      .getByText(new RegExp(await phone.locator("output").innerText()))
      .waitFor();
    const { chooseLevel, customize } = require("./lib/remote-grants.cjs");
    await chooseLevel(group, "view");
    await customize(group, [
      /^(Control agents|Управление агентами)$/,
      /^(Edit files|Редактирование файлов)$/,
      /^(Stage, commit and push|Индекс, коммит и отправка)$/,
    ]);
    if (shots)
      await group.screenshot({ path: path.join(shots, lang + "-grant.png") });
    await group.getByRole("button", { name: /Approve|Одобрить/ }).click();
    const shot = async (name) => {
      if (shots)
        await phone.screenshot({
          path: path.join(shots, lang + "-" + name + ".png"),
        });
    };
    const fileRow = (name) =>
      phone.locator(".file-row").filter({ hasText: name });
    const actions = phone.locator(".workspace > .actions");
    async function confirm(state = "applied") {
      const [res] = await Promise.all([
        phone.waitForResponse(
          (r) =>
            r.url().endsWith("/v2/action") && r.request().method() === "POST",
        ),
        phone.locator("[role=dialog] .primary").click(),
      ]);
      assert.equal(
        (await require("./lib/remote-wire.cjs")(phone, res)).result.state,
        state,
      );
    }
    await phone.locator(".workspace-link").click();
    await fileRow("main.go").click();
    await phone.locator("[data-kind=add]").first().waitFor();
    await shot("diff");
    await actions.locator("button").nth(1).click();
    await phone
      .locator(".workspace h2")
      .filter({ hasText: "notes.txt" })
      .waitFor();
    await actions.locator("button").first().click();
    await phone.locator("[data-kind=add]").first().click();
    await phone.locator("[role=dialog] textarea").fill("Please explain this value.");
    await confirm();
    await phone.locator(".note").waitFor();
    await shot("note");
    await phone.locator(".note button").click();
    await confirm("sent");
    await phone.locator(".answer").first().waitFor();
    assert(
      (await post("chat/read", { id: chat.id })).items.some(
        (i) =>
          i.kind === "user_message" &&
          i.payload.text.includes("Please explain this value."),
      ),
    );
    await phone.locator(".back").click();
    await fileRow("notes.txt").click();
    await phone.locator(".patch").waitFor();
    await phone.locator(".earlier").click();
    await phone.waitForFunction(
      () => document.querySelectorAll(".patch button").length === 320,
    );
    await phone.locator(".workspace-bar .secondary").click();
    await phone.locator(".tabs button").last().click();
    await fileRow("notes.txt").click();
    await phone.locator(".source").waitFor();
    assert.equal((await phone.locator(".source").textContent()).length, 65536);
    await phone.locator(".earlier").click();
    await phone.waitForFunction(
      () => document.querySelector(".source")?.textContent.length === 131072,
    );
    await phone.locator(".workspace-bar .secondary").click();
    await fileRow("main.go").click();
    await actions.locator(".primary").click();
    const edit = phone.locator(".editor");
    await edit.fill(content.replace("42", "43"));
    await shot("edit");
    await fs.writeFile(file, content.replace("42", "44"));
    await actions.locator(".primary").click();
    await confirm("workspaceChanged");
    assert.match(await fs.readFile(file, "utf8"), /44/);
    await phone.locator("[role=dialog] .disk-version").first().waitFor();
    assert.match(
      await phone.locator(".disk-version").first().textContent(),
      /44/,
    );
    assert.match(
      await phone.locator(".disk-version").last().textContent(),
      /43/,
    );
    await shot("conflict");
    await phone.locator("[role=dialog] .primary").click();
    assert.match(await phone.locator(".source").textContent(), /44/);
    await actions.locator(".primary").click();
    await edit.fill(content.replace("42", "45"));
    await actions.locator(".primary").click();
    await confirm();
    assert.match(await fs.readFile(file, "utf8"), /45/);
    await phone.locator(".tabs button").first().click();
    for (const stage of [true, false, true]) {
      await fileRow("main.go").click();
      await actions.locator(".primary").click();
      await confirm();
      assert.equal(
        git("-C", repo, "diff", "--cached", "--name-only"),
        stage ? "main.go" : "",
      );
    }
    await fileRow("main.go").waitFor();
    await shot("changes");
    await actions.locator(".secondary").click();
    await phone.locator("[role=dialog] textarea").fill("Update calculation");
    await shot("commit");
    await confirm();
    await fileRow("notes.txt").waitFor();
    await actions.locator(".primary").click();
    await phone.locator("[role=dialog]").getByText("origin/main").waitFor();
    await confirm();
    assert.equal(
      git("-C", target, "rev-parse", "refs/heads/main"),
      git("-C", repo, "rev-parse", "HEAD"),
    );
    assert.equal(
      git("-C", target, "show", "main:main.go"),
      content.replace("42", "45").trim(),
    );
    assert.deepEqual(errors, []);
    console.log(
      lang,
      "diff, comments, send to agent, large diff, stale edit, edit, stage, unstage, commit, local push passed",
    );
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
