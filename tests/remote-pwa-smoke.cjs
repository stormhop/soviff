const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");
const fs = require("node:fs/promises");
const { existsSync } = require("node:fs");
const os = require("node:os");
const { execFileSync } = require("node:child_process");
const { chromium, webkit } = require(
  process.env.PLAYWRIGHT_MODULE || "playwright",
);
const types = {
  ".js": "text/javascript",
  ".css": "text/css",
  ".html": "text/html",
  ".png": "image/png",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
};

async function run() {
  const site = await fs.mkdtemp(path.join(os.tmpdir(), "remote-site-"));
  let browser, phone, server;
  try {
    await fs.writeFile(path.join(site, "CNAME"), "client.example\n");
    execFileSync(process.execPath, ["scripts/build-remote-site.mjs", site], {
      stdio: "pipe",
    });
    let updated = false;
    server = http.createServer(async (request, response) => {
      const route = new URL(request.url, "http://localhost").pathname;
      const file = path.join(site, route === "/" ? "index.html" : route);
      if (!existsSync(file)) return response.writeHead(404).end();
      let body = await fs.readFile(file);
      if (updated && route === "/sw.js")
        body = body.toString().replace(/const version = "\w+"/, 'const version = "next"');
      if (updated && route === "/")
        body = body.toString().replace("<h1>Soviff", "<h1>Updated Soviff");
      response
        .writeHead(200, {
          "Content-Type": types[path.extname(file)] || "text/plain",
          "Content-Length": Buffer.byteLength(body),
        })
        .end(body);
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const origin = "http://127.0.0.1:" + server.address().port;
    browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
    });
    const context = await browser.newContext({ locale: "en" });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (/Content Security/.test(message.text())) errors.push(message.text());
    });
    await page.goto(origin);
    await page.locator("#manual").waitFor();
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    assert.equal(
      await page
        .locator('meta[name="apple-mobile-web-app-status-bar-style"]')
        .getAttribute("content"),
      "default",
    );
    const icons = await page.evaluate(async () => {
      const { icons } = await (await fetch("/manifest.webmanifest")).json();
      const touch = document.querySelector('link[rel="apple-touch-icon"]');
      const result = [];
      for (const src of new Set([
        touch.getAttribute("href"),
        ...icons.map((icon) => icon.src),
      ])) {
        const image = new Image();
        image.src = src;
        await image.decode();
        const canvas = document.createElement("canvas");
        const size = (canvas.width = canvas.height = image.naturalWidth);
        const context = canvas.getContext("2d");
        context.drawImage(image, 0, 0);
        const darkEdges = [
          [0, 0],
          [size / 2, 0],
          [0, size / 2],
          [0, size - 1],
        ].every(([x, y]) => {
          const [red, green, blue, alpha] = context.getImageData(x, y, 1, 1).data;
          return red < 46 && red > green && green > blue && alpha === 255;
        });
        const top = context.getImageData(size / 2, 0, 1, 1).data;
        const bottom = context.getImageData(size / 2, size - 1, 1, 1).data;
        const beak = context.getImageData(size * .5, size * .67, 1, 1).data;
        result.push([src, darkEdges && top[0] - bottom[0] > 20 && beak[0] > 220 && beak[3] === 255]);
      }
      return result;
    });
    assert.deepEqual(icons, [
      ["/icon-192.png", true],
      ["/icon-512.png", true],
      ["/icon-maskable.png", true],
    ]);
    assert.equal(
      await page.evaluate(async () => {
        await WebAssembly.compile(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]));
        const model = await fetch("/speech/model.bin");
        return model.ok && Number(model.headers.get("Content-Length")) > 1e7;
      }),
      true,
    );
    const workers = await context.newCDPSession(page);
    const registration = new Promise((resolve) =>
      workers.on("ServiceWorker.workerRegistrationUpdated", ({ registrations }) => {
        if (registrations.length) resolve(registrations[0].registrationId);
      }),
    );
    await context.grantPermissions(["notifications"], { origin });
    await workers.send("ServiceWorker.enable");
    await workers.send("ServiceWorker.deliverPushMessage", {
      origin,
      registrationId: await registration,
      data: JSON.stringify({ kind: "approval", thread: "chat-1" }),
    });
    await page.waitForFunction(async () => {
      const ready = await navigator.serviceWorker.ready;
      const [shown] = await ready.getNotifications();
      return (
        shown?.title === "Agent needs permission" &&
        shown.tag === "chat-1" &&
        shown.data.chat === "chat-1"
      );
    });
    await page.reload();
    await context.setOffline(true);
    server.closeAllConnections();
    await page.reload();
    assert.equal(await page.locator("h1").innerText(), "Soviff");
    await context.setOffline(false);
    updated = true;
    await page.evaluate(async () =>
      (await navigator.serviceWorker.getRegistration()).update(),
    );
    const deadline = Date.now() + 10000;
    while (
      (await page.evaluate(async () => (await caches.keys()).join())) !==
      "soviff-next"
    ) {
      assert(Date.now() < deadline, "New version was not installed");
      await page.waitForTimeout(100);
    }
    await page.reload();
    assert.equal(await page.locator("h1").innerText(), "Updated Soviff");
    assert.deepEqual(errors, []);
    phone = await webkit.launch();
    const safari = await phone.newPage({
      locale: "en",
      isMobile: true,
      viewport: { width: 390, height: 780 },
      userAgent:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
    });
    await safari.goto(origin + "/#v4." + "A".repeat(43));
    await safari.locator("#install li").nth(2).waitFor();
    assert.equal(new URL(safari.url()).hash, "");
    await safari.locator("#continue").click();
    await safari
      .locator("main p")
      .filter({ hasText: "Looking for your computer" })
      .waitFor();
    console.log("Offline shell, automatic update and iPhone install steps passed");
  } finally {
    await phone?.close();
    await browser?.close();
    server?.close();
    await fs.rm(site, { recursive: true, force: true });
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
