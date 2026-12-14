const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { openChat, post } = require("./lib/workspace-smoke.cjs");
const playwright = require(process.env.PLAYWRIGHT_MODULE || "playwright");

async function smoke() {
  const preview = await startTempPreview("soviff-chat-images-");
  const { dir, url } = preview;
  const repo = path.join(dir, "project");
  const scenario = path.join(dir, "scenario.jsonl");
  const binary = path.join(dir, "fakeagent");
  let browser, page;
  const shot = async name => {
    if (process.env.REVIEW_SCREENSHOTS) {
      await fs.mkdir(process.env.REVIEW_SCREENSHOTS, { recursive: true });
      await page.screenshot({ path: path.join(process.env.REVIEW_SCREENSHOTS, name + ".png"), animations: "disabled" });
    }
  };
  try {
    await fs.mkdir(repo);
    execFileSync("git", ["init", "-qb", "main", repo]);
    execFileSync("go", ["build", "-o", binary, "./cmd/fakeagent"], { cwd: "apps/desktop" });
    await fs.writeFile(scenario, JSON.stringify({ op: "text_delta", text: "![График локально](./chart.png)\n\n![Вне проекта](../outside.png)\n\n![Уже удалено](./missing.png)" }) + "\n");
    await post(url, "agent/configure", { agent: { providers: [{ id: "fake", name: "Test", kind: "fake", model: "fake-pro", binary, scenario }] } });
    await post(url, "settings/set", { patch: { uiLanguage: "ru", themeMode: "dark" } });
    browser = await playwright[process.env.REVIEW_BROWSER || "chromium"].launch();
    page = await browser.newPage({ locale: "ru", viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message + "\n" + e.stack));
    const { composer } = await openChat(page, url, repo, { provider: "fake" });
    const png = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 960;
      canvas.height = 600;
      const context = canvas.getContext("2d");
      context.fillStyle = "#f4f1e8";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.strokeStyle = "#b5b0a5";
      context.lineWidth = 2;
      for (let x = 80; x < 920; x += 140) {
        context.beginPath(); context.moveTo(x, 60); context.lineTo(x, 520); context.stroke();
      }
      for (let y = 100; y < 520; y += 84) {
        context.beginPath(); context.moveTo(60, y); context.lineTo(920, y); context.stroke();
      }
      context.fillStyle = "#242321";
      context.font = "600 30px sans-serif";
      context.fillText("Project activity", 60, 48);
      context.strokeStyle = "#4e8d78";
      context.lineWidth = 8;
      context.beginPath();
      const points = [[80, 440], [220, 390], [360, 410], [500, 280], [640, 310], [780, 180], [900, 130]];
      points.forEach(([x, y], i) => i ? context.lineTo(x, y) : context.moveTo(x, y));
      context.stroke();
      context.fillStyle = "#de8755";
      points.forEach(([x,y]) => { context.beginPath(); context.arc(x,y,9,0,Math.PI*2); context.fill(); });
      return canvas.toDataURL("image/png").split(",")[1];
    });
    const chart = Buffer.from(png, "base64");
    await fs.writeFile(path.join(repo, "chart.png"), chart);
    await fs.writeFile(path.join(dir, "outside.png"), chart);
    const button = name => page.getByRole("button", { name, exact: true });
    const viewer = page.locator("[data-chat-image-viewer]");
    const checkPreview = async (name, count) => {
      await viewer.getByText(name, { exact: true }).waitFor();
      if (count) await viewer.getByText(count, { exact: true }).waitFor();
      await page.waitForFunction(() => document.querySelector("[data-chat-image-viewer] img")?.naturalWidth === 960);
      await viewer.getByText("100%", { exact: true }).waitFor();
    };
    const close = async () => {
      await viewer.getByRole("button", { name: "Закрыть", exact: true }).click();
      await viewer.waitFor({ state: "detached" });
    };
    const attach = async name => {
      const [chooser] = await Promise.all([page.waitForEvent("filechooser"), button("Прикрепить файл").click()]);
      await chooser.setFiles({ name, mimeType: "image/png", buffer: chart });
      await button("Предпросмотр " + name).waitFor();
    };
    await attach("черновик.png");
    await attach("extra.png");
    await button("Предпросмотр черновик.png").click();
    await checkPreview("черновик.png", "1 / 2");
    await shot("draft-dark-ru");
    await page.keyboard.press("=");
    await viewer.getByText("125%", { exact: true }).waitFor();
    await page.keyboard.press("ArrowRight");
    await checkPreview("extra.png", "2 / 2");
    await close();
    await button("Удалить вложение extra.png").click();
    await composer.fill("Изучи картинку в черновике");
    await Promise.all([page.waitForResponse("**/api/thread/send"), button("Отправить").click()]);
    const markdownImages = page.locator(".native-chat-markdown [data-chat-image]");
    await markdownImages.nth(2).waitFor();
    await markdownImages.nth(1).locator("img").waitFor();
    const sentAttachment = page.locator('[data-native-chat-message-author="user"] [data-chat-image]');
    await sentAttachment.click();
    await checkPreview("черновик.png", "1 / 4");
    assert.ok(await button("Предыдущее изображение").isDisabled());
    await shot("sent-attachment-dark-ru");
    await close();
    await shot("transcript-dark-ru");
    await markdownImages.first().click({ button: "right" });
    const menu = page.getByRole("menuitem", { name: /Открыть файл/ });
    await menu.waitFor();
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "hidden" });
    await markdownImages.first().click();
    await checkPreview("chart.png", "2 / 4");
    await shot("reply-dark-ru");
    await page.keyboard.press("-");
    await viewer.getByText("80%", { exact: true }).waitFor();
    await page.keyboard.press("0");
    await checkPreview("chart.png", "2 / 4");
    await button("Следующее изображение").click();
    await checkPreview("outside.png", "3 / 4");
    await page.keyboard.press("ArrowLeft");
    await checkPreview("chart.png", "2 / 4");
    await button("Увеличить масштаб").click();
    await viewer.getByText("125%", { exact: true }).waitFor();
    const img = viewer.locator("img");
    const area = await img.boundingBox();
    assert.equal(area.width, 1200);
    await page.mouse.move(600, 400);
    await page.mouse.down();
    await page.mouse.move(635, 425, { steps: 4 });
    await page.mouse.up();
    assert.equal((await img.boundingBox()).x, area.x + 35);
    await button("Вписать в окно").click();
    await checkPreview("chart.png", "2 / 4");
    await page.evaluate(() => {
      const clipboard = navigator.clipboard;
      Object.defineProperty(navigator, "clipboard", { value: {
        writeText: async text => { window.copiedPath = text; },
        write: async ([item]) => {
          if (!item.types.includes("image/png")) return clipboard.write([item]);
          window.copiedBytes = (await item.getType("image/png")).size;
        },
      } });
    });
    await button("Скопировать путь к файлу").click();
    await page.waitForFunction(() => window.copiedPath?.endsWith("/project/chart.png"));
    await button("Скопировать изображение").click();
    await page.waitForFunction(() => window.copiedBytes > 0);
    await button("Следующее изображение").click();
    await checkPreview("outside.png", "3 / 4");
    await button("Следующее изображение").click();
    await viewer.getByText("4 / 4").waitFor();
    await viewer.getByText("Не удалось отобразить изображение").waitFor();
    assert.ok(await button("Следующее изображение").isDisabled());
    assert.ok(await button("Скопировать изображение").isDisabled());
    await page.keyboard.press("ArrowLeft");
    await checkPreview("outside.png", "3 / 4");
    await page.keyboard.press("Escape");
    await viewer.waitFor({ state: "detached" });
    await post(url, "settings/set", { patch: { themeMode: "light", uiLanguage: "ru" } });
    await page.waitForFunction(() => !document.documentElement.classList.contains("dark"));
    await markdownImages.first().locator("img").waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains("dark")), false);
    await markdownImages.first().click();
    await checkPreview("chart.png", "2 / 4");
    await shot("reply-light-ru");
    await page.setViewportSize({ width: 580, height: 550 });
    await page.waitForFunction(() => document.querySelector("[data-chat-image-viewer] img")?.clientWidth < 580);
    await shot("narrow-light-ru");
    await page.mouse.click(15, 140);
    await viewer.waitFor({ state: "detached" });
    assert.deepEqual(errors, []);
    console.log("Chat image preview, local image links, gallery navigation and keyboard controls passed");
  } catch (error) {
    if (page) await shot("failure");
    throw error;
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch(error => { console.error(error); process.exitCode = 1; });
