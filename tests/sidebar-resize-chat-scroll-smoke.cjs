const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-resize-scroll-", process.env, { fixture: "demo" });
  let browser;
  try {
    const state = path.join(preview.state, (await fs.readdir(preview.state)).find(name => name.startsWith("demo-")));
    const columns = Array.from({ length: 16 }, (_, index) => "Column " + (index + 1));
    const table = [columns, columns.map(() => "---"), columns.map(() => "Pagination test result")]
      .map(row => "| " + row.join(" | ") + " |").join("\n");
    const paragraphs = Array.from({ length: 16 }, (_, i) =>
      `Paragraph ${i + 1} describes how the pagination results and the next page are checked.`,
    ).join("\n\n");
    const payload = JSON.stringify({ text: [paragraphs, table, paragraphs].join("\n\n") });
    execFileSync("sqlite3", [path.join(state, "soviff.db")], {
      input: `
        PRAGMA trusted_schema=ON;
        UPDATE threads SET status='completed' WHERE id='search';
        UPDATE turns SET status='completed' WHERE id='turn-search';
        UPDATE items SET payload_json='${payload.replaceAll("'", "''")}' WHERE id='answer';
      `,
    });

    browser = await (process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium).launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(10000);
    await page.addInitScript(() => {
      localStorage.setItem("split-diff-open", "true");
      window.dockWidthWrites = [];
      const setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === "hk-dock-w") window.dockWidthWrites.push(Number(value));
        return setItem.call(this, key, value);
      };
    });
    await page.goto(preview.url);
    const transcript = page.locator("[data-native-chat-scroll]:not([data-parked] *, .chat-layer[inert] *):visible");
    const region = transcript.getByRole("table").locator("..");
    await region.waitFor();
    const dock = page.locator(".col-dock");
    const handle = dock.locator(".resizer");
    const handleBox = await handle.boundingBox();
    const x = handleBox.x + handleBox.width / 2;
    const y = handleBox.y + 100;
    const width = async () => (await dock.boundingBox()).width;
    const original = await width();
    const widthWrites = () => page.evaluate(() => window.dockWidthWrites);
    const waitForWidth = (expected) => page.waitForFunction(
      value => document.querySelector(".col-dock")?.getBoundingClientRect().width === value,
      expected,
    );

    await page.mouse.move(x, y);
    await page.mouse.down();
    for (const delta of [30, 95, 155, 110]) {
      await page.mouse.move(x - delta, y, { steps: 4 });
      await waitForWidth(original + delta);
    }
    assert.deepEqual(await widthWrites(), []);
    await page.mouse.move(x - 160, y);
    await page.mouse.up();
    assert.equal(await width(), original + 160);
    assert.deepEqual(await widthWrites(), [original + 160]);

    await page.reload();
    await region.waitFor();
    assert.equal(await width(), original + 160);
    const resized = await handle.boundingBox();
    await page.mouse.move(resized.x + resized.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(1435, y, { steps: 5 });
    await waitForWidth(220);
    await page.mouse.up();
    assert.deepEqual(await widthWrites(), [220]);

    await region.scrollIntoViewIfNeeded();
    await region.hover();
    const scrollMode = await region.evaluate(element => {
      const { overscrollBehaviorX, overscrollBehaviorY } = getComputedStyle(element);
      return [overscrollBehaviorX, overscrollBehaviorY, element.scrollWidth > element.clientWidth];
    });
    assert.deepEqual(scrollMode, ["none", "auto", true]);
    const scrollTop = () => transcript.evaluate(element => element.scrollTop);
    const initialTop = await scrollTop();
    await page.mouse.wheel(4000, 0);
    await page.waitForFunction(() => {
      const element = document.querySelector("[data-native-chat-scroll] table").parentElement;
      return Math.abs(element.scrollLeft - (element.scrollWidth - element.clientWidth)) <= 1;
    });
    await page.mouse.wheel(-4000, 0);
    await page.waitForFunction(() =>
      document.querySelector("[data-native-chat-scroll] table").parentElement.scrollLeft === 0,
    );
    assert.equal(await scrollTop(), initialTop);
    await page.mouse.wheel(0, 120);
    await page.waitForFunction(top => document.querySelector("[data-native-chat-scroll]").scrollTop > top, initialTop);

    if (process.env.REVIEW_SCREENSHOTS) {
      await region.scrollIntoViewIfNeeded();
      await fs.mkdir(process.env.REVIEW_SCREENSHOTS, { recursive: true });
      await page.screenshot({ path: path.join(process.env.REVIEW_SCREENSHOTS, `resize-scroll-${browser.browserType().name()}.png`) });
    }

    await page.setViewportSize({ width: 700, height: 900 });
    await page.locator(".col-dock.overlay").waitFor();
    const overlayHandle = await handle.boundingBox();
    await page.mouse.move(overlayHandle.x + overlayHandle.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(100, y, { steps: 5 });
    await waitForWidth(364);
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    await page.mouse.up();
    await waitForWidth(220);
    assert.deepEqual(await widthWrites(), [220]);

    console.log("Sidebar resize and chat table scroll smoke passed");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch(error => { console.error(error); process.exitCode = 1; });
