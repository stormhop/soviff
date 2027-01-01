const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const sharp = require("sharp");
const { startTempPreview, buildFixture } = require("./lib/temp-preview.cjs");
const decode = require("./lib/remote-qr.cjs");
const { chooseLevel } = require("./lib/remote-grants.cjs");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const shots = process.env.SMOKE_SHOTS;
const spoken = process.platform === "darwin";

function pushReader(record) {
  const receiver = crypto.createECDH("prime256v1");
  const client = receiver.generateKeys();
  const auth = crypto.randomBytes(16);
  const derive = (secret, salt, info, size) =>
    Buffer.from(crypto.hkdfSync("sha256", secret, salt, info, size));
  return {
    client: [...client],
    auth: [...auth],
    async messages() {
      const text = await fs.readFile(record, "utf8").catch(() => "");
      return text
        .split("\n")
        .filter(Boolean)
        .map((line) => {
          const body = Buffer.from(JSON.parse(line).body, "base64");
          const salt = body.subarray(0, 16);
          const sender = body.subarray(21, 86);
          const material = derive(
            receiver.computeSecret(sender),
            auth,
            Buffer.concat([Buffer.from("WebPush: info\0"), client, sender]),
            32,
          );
          const decipher = crypto.createDecipheriv(
            "aes-128-gcm",
            derive(material, salt, "Content-Encoding: aes128gcm\0", 16),
            derive(material, salt, "Content-Encoding: nonce\0", 12),
          );
          decipher.setAuthTag(body.subarray(-16));
          const plain = Buffer.concat([
            decipher.update(body.subarray(86, -16)),
            decipher.final(),
          ]);
          return JSON.parse(plain.subarray(0, -1));
        });
    },
  };
}

async function until(check, message, ms = 10000) {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    assert(Date.now() < deadline, message);
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
}

async function run() {
  const record = path.join(os.tmpdir(), `soviff-push-${process.pid}`);
  const preview = await startTempPreview("remote-phone-", {
    ...process.env,
    SOVIFF_SMOKE_PAIRING: "1",
    SOVIFF_SMOKE_CLIENT: "1",
    SOVIFF_SMOKE_PUSH: record,
  });
  const push = pushReader(record);
  const speech = path.join(preview.dir, "speech.wav");
  if (spoken)
    execFileSync("say", [
      "-v",
      "Samantha",
      "-o",
      speech,
      "--data-format=LEI16@48000",
      "Check the build and commit the changes [[slnc 1500]]",
    ]);
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
    args: [
      "--ignore-certificate-errors",
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      ...(spoken ? [`--use-file-for-fake-audio-capture=${speech}`] : []),
    ],
  });
  let phone;
  const shot = async (name) => {
    if (shots) await phone.screenshot({ path: path.join(shots, `phone-${name}.png`) });
  };
  try {
    if (shots) await fs.mkdir(shots, { recursive: true });
    const desk = await browser.newPage({ locale: "en", viewport: { width: 1150, height: 1000 } });
    const post = async (route, data = {}) => {
      const response = await desk.request.post(preview.url + "/api/" + route, { data });
      assert(response.ok(), route + " " + response.status());
      return response.json();
    };
    const binary = path.join(preview.dir, "fakeagent");
    buildFixture("fakeagent", binary);
    const scenario = path.join(preview.dir, "scenario.jsonl");
    await fs.writeFile(scenario, JSON.stringify({ op: "text_delta", text: "Reply for the phone" }) + "\n");
    await post("agent/configure", {
      agent: { providers: [{ id: "fake", kind: "fake", binary, scenario, name: "Test agent", model: "fake-model" }] },
    });
    await post("settings/set", {
      patch: { uiLanguage: "en", onboarding: { done: true }, agentWorkspaceTrustEnabled: true, turnUndo: false, provider: "fake" },
    });
    const repo = path.join(preview.dir, "Sample");
    execFileSync("git", ["init", "-q", "-b", "main", repo]);
    const project = await post("project/add", { path: repo });
    const [workspace] = await post("workspaces/list", { projectId: project.id });
    const chat = await post("chat/create", { workspaceId: workspace.id, title: "Phone chat", provider: "fake" });
    await desk.goto(preview.url + "/#screen=settings&sec=remote");
    const group = desk.locator(".settings-group").filter({ hasText: /Cloudflare/ });
    await group.getByRole("button", { name: "Show QR code" }).click();
    const context = await browser.newContext({
      ignoreHTTPSErrors: true,
      locale: "en",
      isMobile: true,
      hasTouch: true,
      colorScheme: "dark",
      viewport: { width: 402, height: 812 },
    });
    await context.addInitScript(
      ({ client, auth }) => {
        let permission = localStorage.getItem("test-permission") || "default";
        Object.defineProperty(Notification, "permission", { get: () => permission });
        Notification.requestPermission = async () => {
          permission = "granted";
          localStorage.setItem("test-permission", permission);
          return permission;
        };
        let active = localStorage.getItem("test-push");
        const subscription = () => ({
          endpoint: "https://web.push.apple.com/" + active.slice(0, 20),
          options: {
            applicationServerKey: Uint8Array.from(
              atob(active.replace(/-/g, "+").replace(/_/g, "/")),
              (c) => c.charCodeAt(0),
            ).buffer,
          },
          getKey: (name) => new Uint8Array(name === "auth" ? auth : client).buffer,
          unsubscribe: async () => {
            active = null;
            localStorage.removeItem("test-push");
            return true;
          },
        });
        PushManager.prototype.getSubscription = async () => (active ? subscription() : null);
        PushManager.prototype.subscribe = async ({ userVisibleOnly, applicationServerKey }) => {
          if (!userVisibleOnly) throw Error("Silent push is not allowed");
          active = applicationServerKey;
          localStorage.setItem("test-push", active);
          return subscription();
        };
        Object.defineProperty(document, "hidden", { get: () => !!window.away });
      },
      { client: push.client, auth: push.auth },
    );
    phone = await context.newPage();
    phone.setDefaultTimeout(12000);
    const errors = [];
    phone.on("pageerror", (error) => {
      if (!/access control checks/.test(error.message)) errors.push(error.message);
    });
    await phone.goto((await decode(group)).href);
    await group.getByRole("radio").first().waitFor();
    await chooseLevel(group, "agents");
    await group.getByRole("button", { name: "Approve" }).click();
    const row = phone.locator(".chat-row").filter({ hasText: "Phone chat" });
    await row.waitFor();

    const offer = phone.locator(".offer");
    await offer.waitFor();
    await shot("offer");
    await offer.getByRole("button", { name: "Turn on" }).click();
    await offer.waitFor({ state: "detached" });
    assert.deepEqual(await push.messages(), [{ kind: "ready" }]);

    await row.click();
    const noise = await sharp({
      create: { width: 3000, height: 2000, channels: 3, background: "#808080", noise: { type: "gaussian", mean: 128, sigma: 40 } },
    })
      .jpeg({ quality: 95 })
      .withExif({ IFD3: { GPSLatitude: "43/1 15/1 0/1" } })
      .toBuffer();
    assert(noise.length > 3 << 20);
    const files = phone.locator(".composer input[type=file]");
    await files.setInputFiles([
      { name: "camera.jpg", mimeType: "image/jpeg", buffer: noise },
      { name: "second.jpg", mimeType: "image/jpeg", buffer: noise },
      { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("Notes") },
    ]);
    await phone.locator(".attached").nth(2).waitFor();
    assert.equal(await phone.locator(".attached.photo img").count(), 2);
    await shot("attachments");
    await phone.getByRole("button", { name: "Remove second.jpg" }).click();
    await files.setInputFiles({ name: "large.bin", mimeType: "application/octet-stream", buffer: Buffer.alloc((1 << 20) + 1, 1) });
    await phone.getByText("Choose a non-empty file up to 1 MiB.").waitFor();
    assert.equal(await phone.locator(".attached").count(), 2);

    await phone.locator(".composer textarea").fill("Look at the photo");
    await phone.locator(".composer .primary").last().click();
    await phone.locator(".answer").filter({ hasText: "Reply for the phone" }).waitFor();
    await phone.evaluate(() => {
      window.away = true;
    });
    const sent = await post("chat/read", { id: chat.id });
    const attached = sent.items.find((item) => item.kind === "user_message").payload.attachments;
    assert.equal(attached.length, 2);
    const photo = attached.find((item) => item.kind === "image");
    const picture = await sharp(Buffer.from(photo.content, "base64")).metadata();
    assert(picture.size <= 1 << 19 && picture.width >= 960 && !picture.exif);
    await until(
      async () => (await push.messages()).some((m) => m.kind === "completed" && m.thread === chat.id),
      "No notification about the finished chat",
      25000,
    );

    let blocked = true;
    await context.route(/\/v2\//, (route) => (blocked ? route.abort() : route.continue()));
    await phone.reload();
    await row.waitFor();
    await phone.locator(".offline").filter({ hasText: "Last update" }).waitFor({ timeout: 20000 });
    await shot("saved");
    assert(await phone.getByText("Test agent").first().isVisible());
    blocked = false;
    await phone.locator("header .metadata").filter({ hasText: "Connected" }).waitFor({ timeout: 20000 });
    assert.equal(await offer.count(), 0);
    await phone.goto(new URL("/?chat=" + chat.id, phone.url()).href);
    await phone.locator(".answer").filter({ hasText: "Reply for the phone" }).waitFor();
    assert.equal(new URL(phone.url()).search, "");

    await phone.locator(".microphone").click();
    const sheet = phone.locator("[role=dialog]");
    await sheet.locator("[data-option=en]").click();
    await shot("voice-setup");
    await sheet.getByRole("button", { name: "Download the model, 36 MB" }).click();
    await sheet.getByRole("button", { name: "Done" }).click({ timeout: 30000 });
    await phone.locator(".composer textarea").fill("Please");
    await phone.locator(".microphone").click();
    await phone.locator(".listening").filter({ hasText: "Listening" }).waitFor({ timeout: 20000 });
    assert(await phone.locator(".composer .primary").last().isDisabled());
    const field = phone.locator(".composer textarea");
    if (spoken)
      await until(async () => /commit/i.test(await field.inputValue()), "Speech was not recognized", 30000);
    await shot("listening");
    await phone.getByRole("button", { name: "Stop voice input" }).click();
    await phone.locator(".listening").waitFor({ state: "detached" });
    if (spoken) assert.match(await field.inputValue(), /^Please .*check the build/i);
    await field.fill("Keep this");
    await phone.locator(".microphone").click();
    await phone.locator(".listening").filter({ hasText: "Listening" }).waitFor();
    await phone.getByRole("button", { name: "Discard recording" }).click();
    assert.equal(await field.inputValue(), "Keep this");

    await phone.locator(".shield").click();
    const toggle = phone.getByRole("switch");
    assert.equal(await toggle.getAttribute("aria-checked"), "true");
    await shot("connection");
    await toggle.click();
    await phone.locator('[role=switch][aria-checked="false"]').waitFor();
    await phone.getByRole("button", { name: "Close" }).click();
    await group.getByRole("button", { name: /Revoke|Disconnect/ }).first().click();
    const confirm = desk.getByRole("alertdialog").getByRole("button", { name: /Revoke|Disconnect/ });
    if (await confirm.isVisible().catch(() => false)) await confirm.click();
    await phone.locator("main").filter({ hasText: "Access was revoked" }).waitFor({ timeout: 15000 });
    await phone.reload();
    await phone.locator("main").filter({ hasText: "Access was revoked" }).waitFor({ timeout: 15000 });
    assert.equal(await row.count(), 0);
    assert.deepEqual(errors, []);
    console.log("Notifications, photos, saved chats, chat links, voice input and revoked access passed");
  } catch (error) {
    await shot("failure");
    console.error((await phone?.locator("body").innerText().catch(() => ""))?.slice(0, 800));
    throw error;
  } finally {
    await browser.close();
    await preview.close();
    await fs.rm(record, { force: true });
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
