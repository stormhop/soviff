const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs/promises");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { chromium, webkit } = require(
  process.env.PLAYWRIGHT_MODULE || "playwright",
);
const shots = process.env.SMOKE_SHOTS;
const live = process.env.SOVIFF_REMOTE_LIVE_TEST === "1";
(async () => {
  const preview = await startTempPreview("soviff-remote-test-", {
    ...process.env,
    SOVIFF_SMOKE_PAIRING: live ? "live" : "1",
  });
  const browser = await (process.env.WEBKIT ? webkit : chromium).launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
  });
  try {
    if (shots) await fs.mkdir(shots, { recursive: true });
    const project = path.join(preview.dir, "Sample");
    await fs.mkdir(project);
    require("node:child_process").execFileSync("git", [
      "init",
      "-b",
      "main",
      project,
    ]);
    const desk = await browser.newPage({
      viewport: { width: 1080, height: 840 },
    });
    desk.setDefaultTimeout(9000);

    const post = async (route, data) => {
      const res = await desk.request.post(preview.url + "/api/" + route, {
        data,
      });
      assert(res.ok(), route);
      return res.json();
    };
    const record = await post("project/add", { path: project });
    const checkStream = await require("./lib/remote-stream.cjs").prepareStream(
      preview,
      post,
      project,
      record,
    );
    const { readerFixture, checkReader } = require("./lib/remote-reader.cjs");
    await readerFixture(preview, post, record);
    for (const [lang, theme] of [
      ["ru", "dark"],
      ["en", "light"],
    ]) {
      const prefix =
        (process.env.WEBKIT ? "webkit" : "chrome") + "-" + lang + "-";
      await post("settings/set", {
        patch: {
          uiLanguage: lang,
          themeMode: theme,
          onboarding: { done: true },
        },
      });
      await desk.goto("about:blank");
      await desk.goto(preview.url + "/#screen=settings&sec=remote");
      const group = desk
        .locator(".settings-group")
        .filter({ hasText: /Cloudflare/ });
      if (live && lang === "ru") {
        const start = group.getByRole("button", {
          name: "Запустить туннель Cloudflare",
        });
        await start.click();
        await group.getByText(/Запускаем туннель/).waitFor();
        if (shots)
          await group.screenshot({
            path: path.join(shots, prefix + "starting.png"),
          });
        await group.getByRole("combobox").waitFor({ timeout: 145000 });
      }
      await group.getByRole("combobox").click();
      await desk.getByRole("option").filter({ hasText: "Sample" }).click();
      await group
        .getByRole("button", { name: /Show QR code|Показать QR-код/ })
        .click();
      const link = await require("./lib/remote-qr.cjs")(group);
      const phone = await browser.newPage({
        viewport: { width: 390, height: 844 },
        locale: lang,
        ignoreHTTPSErrors: !live,
        colorScheme: theme,
        isMobile: true,
      });
      phone.setDefaultTimeout(8000);
      if (live) {
        phone.on("response", (response) => {
          const route = new URL(response.url()).pathname;
          if (
            !response.ok() ||
            ["/reader.js", "/v1/pair/finish"].includes(route)
          )
            console.log(
              lang,
              route,
              response.status(),
              response.headers()["content-encoding"] || "",
            );
        });
        phone.on("requestfailed", (req) =>
          console.log(
            lang,
            new URL(req.url()).pathname,
            req.failure()?.errorText,
          ),
        );
      }
      phone.on("request", (r) => {
        assert(!r.url().includes(link.hash.slice(1).split(".")[1]));
      });
      const errors = [];
      phone.on("pageerror", (e) => {
        const error = String(e.stack || e.message || e.name)
          .replace(/https?:\/\/[^/\s]+/g, "origin")
          .replace(/#[^\s]+/g, "#hidden");
        if (live) console.error(lang, "Browser error", error.slice(0, 480));
        errors.push(error);
      });
      if (live)
        assert.equal(link.hostname.endsWith(".trycloudflare.com"), true);
      await phone.goto(link.href);
      await phone.waitForFunction(
        () => document.querySelector("output")?.textContent.length === 6,
      );
      assert.equal(new URL(phone.url()).hash, "");
      const code = await phone.locator("output").innerText();
      await group.getByText(new RegExp(code)).waitFor();
      if (shots)
        await group.screenshot({
          path: path.join(shots, prefix + "pending.png"),
        });
      if (shots)
        await phone.screenshot({
          path: path.join(shots, prefix + "phone.png"),
        });
      await require("./lib/remote-grants.cjs").chooseLevel(group, "view");
      const approvedAt = Date.now();
      await group.getByRole("button", { name: /Approve|Одобрить/ }).click();
      await phone.getByText(/^(Connected|Подключено)$/).waitFor();
      console.log(
        lang,
        "Reader opened after approval in",
        Date.now() - approvedAt,
        "ms",
      );
      await group.getByText(/Last active|Последняя активность/).waitFor();
      await group.getByText(/Device connected|Устройство подключено/).waitFor();
      if (shots)
        await group.screenshot({
          path: path.join(shots, prefix + "active.png"),
        });
      await checkReader(phone, lang, shots, prefix);
      await checkStream(phone, lang === "en");
      await phone.reload();
      await phone.getByText(/^(Connected|Подключено)$/).waitFor();
      if (lang === "en") {
        await group.getByRole("button", { name: "Stop remote access" }).click();
      } else {
        await group.getByText(/Revoke access|Отозвать доступ/).click();
      }
      await phone
        .getByRole("status")
        .filter({ hasText: /Disconnected|Нет подключения/ })
        .waitFor();
      if (lang === "ru") {
        await phone.reload();
        await phone
          .getByRole("status")
          .filter({ hasText: /Disconnected|Нет подключения/ })
          .waitFor();
      }
      assert.deepEqual(errors, []);
      await phone.close();
      if (lang === "en") {
        await group.getByText("Remote access is off").waitFor();
        await group.locator("button:enabled").waitFor();
        assert.equal(await group.locator("img").count(), 0);
        if (shots)
          await group.screenshot({
            path: path.join(shots, prefix + "off.png"),
          });
      }
      console.log(lang, theme, "QR, session, reload, revoke passed");
    }
  } finally {
    await browser.close();
    await preview.close();
  }
})().catch((e) => {
  console.error(String(e).replace(/#[^\s"]+/g, "#hidden"));
  process.exitCode = 1;
});
