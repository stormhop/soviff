const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const playwright = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { openChat, post } = require("./lib/workspace-smoke.cjs");

async function speak(dir, voice, text) {
  const source = path.join(dir, voice + ".aiff");
  const target = path.join(dir, voice + ".wav");
  execFileSync("say", ["-v", voice, "-o", source, text]);
  execFileSync("afconvert", ["-f", "WAVE", "-d", "LEI16@48000", "-c", "1", source, target]);
  return (await fs.readFile(target)).toString("base64");
}

function installMicrophone() {
  let context;
  const unlock = () => {
    context = new AudioContext({ sampleRate: 48000 });
    void context.resume();
  };
  window.addEventListener("pointerdown", unlock, true);
  window.addEventListener("keydown", (event) => { if (event.key.toLowerCase() === "e" && !event.repeat) unlock(); }, true);
  MediaDevices.prototype.enumerateDevices = async () => [{ kind: "audioinput", label: "Test microphone", deviceId: "test" }];
  MediaDevices.prototype.getUserMedia = async () => {
    const bytes = Uint8Array.from(atob(window.testSpeech), (char) => char.charCodeAt(0));
    const source = context.createBufferSource();
    source.buffer = await context.decodeAudioData(bytes.buffer);
    const output = context.createMediaStreamDestination();
    source.connect(output);
    source.start(context.currentTime + 0.3);
    window.speechEnded = new Promise((resolve) => { source.onended = () => setTimeout(resolve, 300); });
    window.testStream = output.stream;
    return output.stream;
  };
}

async function smoke() {
  const preview = await startTempPreview("soviff-voice-");
  const { dir, url } = preview;
  const repo = path.join(dir, "project");
  let browser;
  try {
    const russian = await speak(dir, "Milena", "Запусти тесты и открой пул реквест.");
    const english = await speak(dir, "Samantha", "Please run the integration tests.");
    await fs.mkdir(repo);
    execFileSync("git", ["init", "-qb", "main", repo]);
    await post(url, "settings/set", { patch: { uiLanguage: "en", themeMode: "dark", voiceLanguage: "ru", voiceWords: "пул реквест = pull request" } });
    browser = await playwright[process.env.REVIEW_BROWSER || "chromium"].launch();
    const page = await browser.newPage({ locale: "en-US", viewport: { width: 1280, height: 860 } });
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const outside = [];
    page.on("request", (request) => { if (!request.url().startsWith(url) && /^https?:/.test(request.url())) outside.push(request.url()); });
    await page.addInitScript(installMicrophone);
    const say = (speech) => page.evaluate((data) => { window.testSpeech = data; }, speech);
    const shot = async (name) => {
      if (!process.env.REVIEW_SCREENSHOTS) return;
      await fs.mkdir(process.env.REVIEW_SCREENSHOTS, { recursive: true });
      await page.screenshot({ path: path.join(process.env.REVIEW_SCREENSHOTS, name + ".png"), animations: "disabled" });
    };
    const { composer } = await openChat(page, url, repo, { provider: "codex" });
    const mic = page.getByRole("button", { name: "Voice input", exact: true });
    const recording = page.getByRole("button", { name: "Stop voice input", exact: true });
    const text = async () => (await composer.innerText()).trim();

    await say(russian);
    await composer.fill("План: . Готово");
    await composer.press("End");
    for (let i = 0; i < 8; i++) await page.keyboard.press("ArrowLeft");
    await mic.click();
    await recording.waitFor();
    await composer.getByText("План: Запусти", { exact: false }).waitFor();
    await shot("voice-recording");
    await page.evaluate(() => window.speechEnded);
    await page.keyboard.press("Enter");
    await mic.waitFor();
    assert.match(await text(), /^План: Запусти тесты? и открой pull request\. Готово$/);
    assert.equal(await page.evaluate(() => window.testStream.getTracks()[0].readyState), "ended");
    await composer.press("ControlOrMeta+z");
    assert.equal(await text(), "План: . Готово");

    await composer.fill("Keep");
    await page.keyboard.press("ControlOrMeta+e");
    await recording.waitFor();
    await composer.getByText("Запусти", { exact: false }).waitFor();
    await page.keyboard.press("Escape");
    await mic.waitFor();
    assert.equal(await text(), "Keep");

    await post(url, "settings/set", { patch: { voiceLanguage: "app" } });
    await page.reload();
    await composer.waitFor();
    await say(english);
    await composer.fill("");
    await page.keyboard.down("ControlOrMeta");
    await page.keyboard.down("e");
    await recording.waitFor();
    await page.evaluate(() => window.speechEnded);
    await page.keyboard.up("e");
    await page.keyboard.up("ControlOrMeta");
    await mic.waitFor();
    assert.match(await text(), /^Please run the integration tests\.?$/);

    await page.route("**/speech/model.bin", (route) => route.fulfill({ status: 500 }));
    await page.reload();
    await composer.waitFor();
    await say(english);
    await mic.click();
    await page.getByText("Could not load speech recognition").first().waitFor();
    await mic.waitFor();

    await page.goto(url + "/#screen=settings&sec=chat-ui");
    const language = page.getByRole("combobox", { name: "Speech language" });
    await language.scrollIntoViewIfNeeded();
    await page.getByRole("combobox", { name: "Microphone for voice input" }).click();
    await page.getByRole("option", { name: "Test microphone" }).click();
    await page.getByRole("textbox", { name: "Words to recognize" }).scrollIntoViewIfNeeded();
    await shot("voice-settings");
    assert.equal((await post(url, "settings/get", {})).voiceMicrophone, "Test microphone");
    assert.deepEqual(outside, []);
    assert.deepEqual(errors, []);
    console.log("Voice input: live text, undo, discard, push to talk, languages, terms and settings passed");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch((error) => { console.error(error); process.exitCode = 1; });
