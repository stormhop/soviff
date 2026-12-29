const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function run() {
  const preview = await startTempPreview("soviff-scrollbars-", process.env, { fixture: "demo" });
  let browser;
  try {
    browser = await chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] });
    const page = await browser.newPage({ viewport: { width: 1200, height: 700 } });
    page.setDefaultTimeout(8000);
    const shot = async (name) => {
      if (process.env.SMOKE_SHOTS) await page.screenshot({ path: process.env.SMOKE_SHOTS + "/scrollbars-" + name + ".png" });
    };
    await page.goto(preview.url);
    const native = () => page.evaluate(() => {
      const probe = document.createElement("div");
      probe.style.cssText = "position:fixed;width:100px;height:100px;overflow:scroll";
      const field = document.createElement("textarea");
      document.body.append(probe, field);
      const size = {
        list: [probe.offsetWidth - probe.clientWidth, probe.offsetHeight - probe.clientHeight],
        field: field.offsetWidth - field.clientWidth - 2 * parseFloat(getComputedStyle(field).borderLeftWidth),
        thumb: getComputedStyle(probe, "::-webkit-scrollbar-thumb").backgroundColor,
      };
      probe.remove();
      field.remove();
      return size;
    });
    const slider = async (selector) => {
      const node = page.locator(selector).first();
      await node.waitFor({ state: "attached" });
      return node.evaluate((el) => {
        const css = getComputedStyle(el);
        return {
          width: el.offsetWidth - parseFloat(css.borderLeftWidth) - parseFloat(css.borderRightWidth),
          edge: parseFloat(css.borderRightWidth),
          color: css.backgroundColor,
        };
      });
    };
    const base = await native();
    assert.deepEqual([base.list, base.field], [[11, 11], 11]);
    const same = { width: 5, edge: 3, color: base.thumb };
    const wide = { width: 20, edge: 0, color: base.thumb };
    await page.getByRole("tab", { name: /index\.ts/ }).click();
    assert.deepEqual(await slider(".monaco-editor .editor-scrollable > .scrollbar.vertical > .slider"), wide);
    await shot("editor");
    await page.locator(".scm-scroll").getByText("index.ts").click();
    assert.deepEqual(await slider(".monaco-diff-editor .modified .editor-scrollable > .scrollbar.vertical > .slider"), wide);
    await page.locator(".monaco-diff-editor .diffViewport").first().waitFor({ state: "attached" });
    await shot("diff");
    await page.getByRole("tab", { name: /Terminal 1/ }).click();
    await page.locator(".xterm-screen:visible").click();
    await page.keyboard.type("seq 300\n");
    const terminal = ".xterm .scrollbar.vertical > .slider";
    await page.waitForFunction((selector) => {
      const el = document.querySelector(selector);
      return el && el.offsetHeight < el.parentElement.offsetHeight;
    }, terminal);
    assert.deepEqual(await slider(terminal), same);
    await page.mouse.move(5, 5);
    await page.waitForTimeout(1500);
    assert.ok(await page.locator(terminal).first().evaluate((el) => {
      const box = el.getBoundingClientRect();
      return getComputedStyle(el.parentElement).opacity === "1"
        && document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === el;
    }), "the terminal scrollbar stays visible above the text");
    await shot("terminal");
    console.log("Shared scrollbar in lists, fields and terminal, wide scrollbar in file editors passed");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
