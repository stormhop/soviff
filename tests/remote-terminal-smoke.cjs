const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const decode = require("./lib/remote-qr.cjs");
const { chromium, webkit } = require(
  process.env.PLAYWRIGHT_MODULE || "playwright",
);
const shots = process.env.SMOKE_SHOTS;
async function run() {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "soviff-remote-pty-"));
  const preview = await startTempPreview("remote-terminal-", {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    SOVIFF_SMOKE_PAIRING: "1",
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
    desk.setDefaultTimeout(11000);
    const post = async (route, data = {}) => {
      const res = await desk.request.post(preview.url + "/api/" + route, {
        data,
      });
      assert.equal(res.status(), 200, route);
      return res.json();
    };
    const repo = path.join(preview.dir, "Sample");
    execFileSync("git", ["init", "-b", "main", repo]);
    await post("settings/set", {
      patch: {
        uiLanguage: lang,
        themeMode: lang === "ru" ? "dark" : "light",
        onboarding: { done: true },
        terminalShell: "/bin/sh",
        terminalScrollback: 12,
      },
    });
    const project = await post("project/add", { path: repo });
    const [ws] = await post("workspaces/list", { projectId: project.id });
    const term = await post("pty/open", {
      workspaceId: ws.id,
      id: "shared-shell",
      title: "Build shell",
    });
    await desk.goto(preview.url + "/#screen=settings&sec=remote");
    const group = desk
      .locator(".settings-group")
      .filter({ hasText: /Cloudflare/ });
    async function device(write) {
      const phone = await browser.newPage({
        locale: lang,
        viewport: { width: lang === "ru" ? 320 : 390, height: 780 },
        isMobile: true,
        ignoreHTTPSErrors: true,
        colorScheme: lang === "ru" ? "dark" : "light",
      });
      phone.setDefaultTimeout(11000);
      await phone.addInitScript(() => {
        window.WebSocket = class extends WebSocket {
          constructor(...a) {
            super(...a);
            window.lastSocket = this;
          }
        };
      });
      if (write)
        await group
          .getByRole("button", { name: /Entire app|Весь Soviff/ })
          .click();
      else {
        await group.getByRole("combobox").click();
        await desk.getByRole("option").filter({ hasText: "Sample" }).click();
      }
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
      await customize(group);
      await group.getByRole("combobox").click();
      await desk
        .getByRole("option")
        .filter({
          hasText: write
            ? /All current and future terminals|Все текущие и будущие терминалы/
            : /Build shell/,
        })
        .click();
      const input = group.getByRole("switch", {
        name: /Allow terminal input|Разрешить ввод/,
      });
      assert.equal(await input.getAttribute("aria-checked"), "false");
      if (write) await input.click();
      await group.getByRole("button", { name: /Approve|Одобрить/ }).click();
      await phone
        .locator(write ? ".shortcuts button" : ".workspace-link")
        .filter({ hasText: "Build shell" })
        .click();
      await phone.locator('.state[data-state="completed"]').waitFor();
      return phone;
    }
    const observer = await device(false);
    const writer = await device(true);
    assert.equal(await observer.locator(".composer").count(), 0);
    const box = writer.locator(".composer textarea");
    const button = writer.locator(".composer .primary");
    await box.fill("printf 'once\\n' >> count; printf 'Привет-%s\\n' 42");
    await button.click();
    for (const phone of [writer, observer])
      await phone
        .locator(".xterm-rows")
        .getByText("Привет-42", { exact: false })
        .first()
        .waitFor();
    await writer.evaluate(() => window.lastSocket.close());
    await writer.waitForTimeout(1100);
    await writer.setViewportSize({ width: 700, height: 350 });
    await writer.setViewportSize({ width: 390, height: 780 });
    await box.fill("echo one\necho two");
    writer.once("dialog", (dialog) => dialog.dismiss());
    await button.click();
    assert.equal(await box.inputValue(), "echo one\necho two");
    await post("pty/input", {
      id: term.id,
      data: "seq 1 8000; echo DONE-FAST\\n".replace("\\n", "\r"),
    });
    await writer
      .locator(".xterm-rows")
      .getByText("DONE-FAST", { exact: false })
      .first()
      .waitFor();
    assert.equal(
      (await fs.readFile(path.join(repo, "count"), "utf8")).trim(),
      "once",
    );
    await box.fill("");
    if (shots)
      await writer.screenshot({
        path: path.join(shots, lang + "-terminal.png"),
      });
    await group
      .getByRole("button", { name: /Revoke access|Отозвать доступ/ })
      .last()
      .click();
    await writer
      .getByRole("status")
      .filter({ hasText: /Disconnected|Нет подключения/ })
      .waitFor();
    await post("pty/input", { id: term.id, data: "echo locally-alive\r" });
    await observer
      .locator(".xterm-rows")
      .getByText("locally-alive", { exact: false })
      .first()
      .waitFor();
    assert.equal((await post("pty/list"))[0].pid, term.pid);
    console.log(
      "Two clients, Unicode, reconnect, single input, rapid output, rotation, paste cancellation and revoke passed",
    );
  } finally {
    await browser.close();
    await preview.close();
    await fs.rm(home, { recursive: true, force: true });
  }
}
run().catch((e) => {
  console.error(e.stack?.replace(/#[^\s]+/g, "#hidden"));
  process.exitCode = 1;
});
