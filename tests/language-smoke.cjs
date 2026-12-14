const assert = require("node:assert/strict");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

(async () => {
  const preview = await startTempPreview("soviff-language-");
  const engine = process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium;
  const browser = await engine.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE || undefined });
  try {
    const errors = [];
    async function open(locale) {
      const page = await browser.newPage({ locale, viewport: { width: 1280, height: 900 } });
      page.on("pageerror", (e) => errors.push(e.message));
      await page.goto(preview.url + "/#screen=settings&sec=general");
      return page;
    }
    const page = await open("ru-RU");
    const language = (page, name) => page.getByRole("combobox", { name, exact: true });
    const picker = language(page, "Язык интерфейса");
    await picker.waitFor();
    assert.equal(await page.locator("html").getAttribute("lang"), "ru");
    if (process.env.LANGUAGE_SCREENSHOT) await page.screenshot({ path: process.env.LANGUAGE_SCREENSHOT });
    await page.locator('[data-settings-section="shortcuts"]').click();
    const shortcuts = page.locator("#shortcut-filter-search");
    await shortcuts.waitFor();
    assert.equal(await shortcuts.getAttribute("placeholder"), "Команда или клавиши");
    const fits = await shortcuts.evaluate(async input => {
      await document.fonts.ready;
      const style = getComputedStyle(input);
      const context = document.createElement("canvas").getContext("2d");
      context.font = style.font;
      return context.measureText(input.placeholder).width <=
        input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    });
    assert.ok(fits);
    const rows = page.locator(".shortcut-layout [data-settings-row]");
    const count = await rows.count();
    await shortcuts.fill("терминал");
    assert.ok(await rows.count() > 0 && await rows.count() < count);
    await page.getByRole("combobox", { name: "Найти в настройках" }).fill("язык");
    await page.getByRole("option", { name: /Язык интерфейса/ }).click();
    assert.match(new URL(page.url()).hash, /target=interface-language/);
    await picker.click();
    await page.getByRole("option", { name: "English", exact: true }).click();
    await language(page, "Interface language").waitFor();
    assert.equal(await page.locator("html").getAttribute("lang"), "en");
    const fresh = await open("ru-RU");
    await language(fresh, "Interface language").click();
    await fresh.getByRole("option", { name: "Русский", exact: true }).click();
    await language(fresh, "Язык интерфейса").waitFor();
    const english = await open("en-US");
    await language(english, "Язык интерфейса").click();
    await english.getByRole("option", { name: "Как в системе", exact: true }).click();
    await language(english, "Interface language").waitFor();
    assert.equal(await english.locator("html").getAttribute("lang"), "en");
    async function changeSystemLanguage(page, tag) {
      await page.evaluate((tag) => {
        Object.defineProperty(navigator, "languages", { configurable: true, value: [tag] });
        window.dispatchEvent(new Event("languagechange"));
      }, tag);
    }
    await changeSystemLanguage(english, "ru-RU");
    await language(english, "Язык интерфейса").click();
    await english.getByRole("option", { name: "English", exact: true }).click();
    await changeSystemLanguage(english, "ru");
    await language(english, "Interface language").waitFor();
    assert.deepEqual(errors, []);
    console.log("Language switching, Russian settings search, system selection and persistence passed");
  } finally {
    await browser.close();
    await preview.close();
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });
