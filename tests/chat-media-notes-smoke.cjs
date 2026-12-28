const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { openChat, post } = require("./lib/workspace-smoke.cjs");
const playwright = require(process.env.PLAYWRIGHT_MODULE || "playwright");

async function smoke() {
  const preview = await startTempPreview("soviff-media-notes-");
  const { dir, url } = preview;
  const repo = path.join(dir, "project");
  const scenario = path.join(dir, "scenario.jsonl");
  const binary = path.join(dir, "fakeagent");
  let browser, page;
  const shot = async (name) => {
    if (process.env.REVIEW_SCREENSHOTS) {
      await fs.mkdir(process.env.REVIEW_SCREENSHOTS, { recursive: true });
      await page.screenshot({ path: path.join(process.env.REVIEW_SCREENSHOTS, name + ".png"), animations: "disabled" });
    }
  };
  try {
    await fs.mkdir(repo);
    execFileSync("git", ["init", "-qb", "main", repo]);
    execFileSync("go", ["build", "-o", binary, "./cmd/fakeagent"], { cwd: "apps/desktop" });
    await fs.copyFile(path.join(__dirname, "fixtures", "clip.webm"), path.join(repo, "demo.webm"));
    const text = "![График](./chart.png)\n\nЗапись: [demo.webm](./demo.webm)\n\n![Ролик](./demo.webm)";
    await fs.writeFile(scenario, JSON.stringify({ op: "text_delta", text }) + "\n");
    await post(url, "agent/configure", { agent: { providers: [{ id: "fake", name: "Test", kind: "fake", model: "fake-pro", binary, scenario }] } });
    await post(url, "settings/set", { patch: { uiLanguage: "ru", themeMode: "dark" } });
    browser = await playwright[process.env.REVIEW_BROWSER || "chromium"].launch();
    page = await browser.newPage({ locale: "ru", viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message + "\n" + e.stack));
    const { composer } = await openChat(page, url, repo, { provider: "fake" });
    const png = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 800;
      canvas.height = 500;
      const context = canvas.getContext("2d");
      context.fillStyle = "#f4f1e8";
      context.fillRect(0, 0, 800, 500);
      context.fillStyle = "#4e8d78";
      [120, 260, 340, 210, 400].forEach((height, i) => context.fillRect(80 + i * 135, 460 - height, 90, height));
      return canvas.toDataURL("image/png").split(",")[1];
    });
    await fs.writeFile(path.join(repo, "chart.png"), Buffer.from(png, "base64"));
    const button = (name) => page.getByRole("button", { name, exact: true });
    const viewer = page.locator("[data-chat-image-viewer]");
    const overlay = viewer.locator("[data-notes-overlay]");
    const panel = viewer.locator("[data-notes-panel]");
    const note = (number) => panel.getByRole("textbox", { name: "Пометка " + number, exact: true });
    const saved = async () => {
      const [download] = await Promise.all([page.waitForEvent("download"), button("Скачать").click()]);
      return { name: download.suggestedFilename(), size: (await fs.stat(await download.path())).size };
    };

    await composer.fill("Покажи результат");
    await Promise.all([page.waitForResponse("**/api/thread/send"), button("Отправить").click()]);
    const media = page.locator('.native-chat-markdown :is([data-chat-image], .md-link[aria-haspopup="dialog"])');
    await media.nth(2).waitFor();
    assert.equal(await media.count(), 3);
    assert.equal(await media.nth(1).innerText(), "demo.webm");
    await media.nth(0).locator("img").waitFor();
    await media.nth(2).locator("video").waitFor();
    await page.waitForFunction(() => document.querySelector(".native-chat-markdown video")?.currentTime > 0);
    await shot("transcript");

    await media.nth(0).click();
    await viewer.getByText("1 / 3", { exact: true }).waitFor();
    await page.waitForFunction(() => document.querySelector("[data-chat-image-viewer] img")?.naturalWidth === 800);
    assert.deepEqual(await saved(), { name: "chart.png", size: Buffer.from(png, "base64").length });
    await button("Добавить пометки").click();
    const box = await overlay.boundingBox();
    const image = await viewer.locator("img").boundingBox();
    assert.deepEqual(box, image);
    await page.mouse.move(box.x + 80, box.y + 100);
    await page.mouse.down();
    await page.mouse.move(box.x + 240, box.y + 300, { steps: 4 });
    await page.mouse.up();
    await note(1).fill("Сделать столбец выше");
    await page.keyboard.press("ArrowRight");
    await viewer.getByText("1 / 3", { exact: true }).waitFor();
    await note(1).press("Enter");
    await page.mouse.click(box.x + 600, box.y + 250);
    await note(2).fill("Подписать ось");
    await shot("image-notes");
    assert.ok(await button("Следующее изображение").isDisabled());
    await page.mouse.click(box.x + 500, box.y + 50);
    await note(3).press("Escape");
    await note(3).waitFor({ state: "detached" });
    assert.equal(await overlay.locator("[data-note-mark]").count(), 2);
    await button("Закрыть и добавить пометки в сообщение").click();
    await viewer.waitFor({ state: "detached" });
    await button("Предпросмотр chart-notes.png").waitFor();
    const draft = await composer.innerText();
    assert.match(draft, /Пометки к chart\.png/);
    assert.match(draft, /1\. Сделать столбец выше/);
    assert.match(draft, /2\. Подписать ось/);
    await button("Предпросмотр chart-notes.png").click();
    await page.waitForFunction(() => document.querySelector("[data-chat-image-viewer] img")?.naturalWidth === 800);
    const marked = await page.evaluate(() => {
      const source = document.querySelector("[data-chat-image-viewer] img");
      const canvas = document.createElement("canvas");
      canvas.width = 800;
      canvas.height = 500;
      const context = canvas.getContext("2d");
      context.drawImage(source, 0, 0);
      return [...context.getImageData(160, 100, 1, 1).data];
    });
    assert.ok(marked[0] > 200 && marked[1] < 100, "Box is missing from the attached image: " + marked);
    await page.keyboard.press("Escape");
    await viewer.waitFor({ state: "detached" });
    await shot("draft");

    await media.nth(1).click();
    await viewer.getByText("2 / 3", { exact: true }).waitFor();
    const video = viewer.locator("video");
    await page.waitForFunction(() => document.querySelector("[data-chat-image-viewer] video")?.readyState >= 2);
    assert.equal((await saved()).name, "demo.webm");
    await button("Воспроизвести").click();
    await page.waitForFunction(() => document.querySelector("[data-chat-image-viewer] video").currentTime > 0.2);
    await button("Добавить пометки").click();
    assert.equal(await video.evaluate((el) => el.paused), true);
    const seek = async (time) => {
      await video.evaluate((el, time) => { el.currentTime = time; }, time);
      await page.waitForFunction((time) => {
        const el = document.querySelector("[data-chat-image-viewer] video");
        return !el.seeking && Math.abs(el.currentTime - time) < 0.05;
      }, time);
    };
    const frame = await overlay.boundingBox();
    await seek(1);
    await page.mouse.click(frame.x + 60, frame.y + 60);
    await note(1).fill("Кнопка мигает");
    await note(1).press("Enter");
    await seek(2);
    await page.waitForFunction(() => !document.querySelector("[data-note-mark]"));
    await page.mouse.click(frame.x + 160, frame.y + 90);
    await note(2).fill("Здесь пусто");
    await shot("video-notes");
    await panel.getByRole("button", { name: "Изменить пометку 1", exact: true }).click();
    await overlay.locator('[data-note-mark="1"]').waitFor();
    assert.ok(Math.abs(await video.evaluate((el) => el.currentTime) - 1) < 0.05);
    await button("Закрыть и добавить пометки в сообщение").click();
    await viewer.waitFor({ state: "detached" });
    await button("Предпросмотр demo-0-01-notes.png").waitFor();
    await button("Предпросмотр demo-0-02-notes.png").waitFor();
    assert.match(await composer.innerText(), /Момент 0:01 \(demo-0-01-notes\.png\):\s+1\. Кнопка мигает\s+Момент 0:02/);

    await media.nth(2).click();
    await viewer.getByText("3 / 3", { exact: true }).waitFor();
    await page.setViewportSize({ width: 620, height: 640 });
    await page.waitForFunction(() => document.querySelector("[data-chat-image-viewer] video")?.readyState >= 2);
    await button("Добавить пометки").click();
    await panel.waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await shot("video-narrow");
    await page.keyboard.press("Escape");
    await viewer.waitFor({ state: "detached" });
    await page.setViewportSize({ width: 1440, height: 900 });
    await media.nth(1).click();
    await button("Открыть в редакторе").click();
    await viewer.waitFor({ state: "detached" });
    await page.getByRole("tab", { name: "demo.webm", exact: true }).waitFor();
    assert.deepEqual(errors, []);
    console.log("Image and video notes, frame capture, downloads and opening media in the editor passed");
  } catch (error) {
    if (page) await shot("failure");
    throw error;
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch((error) => { console.error(error); process.exitCode = 1; });
