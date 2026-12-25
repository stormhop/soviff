const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-chat-markdown-tables-", process.env, { fixture: "demo" });
  let browser;
  try {
    const state = path.join(preview.state, (await fs.readdir(preview.state)).find(name => name.startsWith("demo-")));
    const headers = Array.from({ length: 14 }, (_, index) => `Wide ${index + 1}`);
    const wideTable = [
      headers,
      headers.map(() => "---"),
      headers.map((_, index) => `Value ${index + 1}`),
    ].map(row => `| ${row.join(" | ")} |`).join("\n");
    const markdown = [
      "## Two columns",
      "",
      "| Name | Amount |",
      "| --- | ---: |",
      "| Total | 42 |",
      "| Formula | $x^2$ |",
      "",
      "## Explicit alignment and unusual cell content",
      "",
      "| Left | Center | Right | Notes |",
      "| :--- | :---: | ---: | --- |",
      "| A long label that should wrap inside its column | Centered text | 9 | a `pipe|inside` and line one<br>line two with [a long link label](https://example.com/a/very/long/path/that/should/wrap/in/the/cell) |",
      "| Short | Another value | 18 | plain text |",
      "",
      "Text after the table must remain outside it.",
      "",
      "## Wide table",
      "",
      wideTable,
      "",
      "```markdown",
      "| this | remains | code |",
      "| --- | --- | --- |",
      "```",
    ].join("\n");
    const boundary = markdown.indexOf("| Total");
    const payload = (text) => JSON.stringify({ text }).replaceAll("'", "''");
    execFileSync("sqlite3", [path.join(state, "soviff.db")], {
      input: `
        PRAGMA trusted_schema=ON;
        UPDATE threads SET status='completed' WHERE id='search';
        UPDATE turns SET status='completed' WHERE id='turn-search';
        UPDATE items SET payload_json='${payload(markdown.slice(0, boundary))}' WHERE id='answer';
        INSERT INTO items(id, thread_id, turn_id, seq_order, kind, status, payload_json)
          SELECT 'continuation', thread_id, turn_id, seq_order+1, kind, status, '${payload(markdown.slice(boundary))}'
          FROM items WHERE id='answer';
        WITH agents(name) AS (VALUES ('claude'), ('antigravity'))
        INSERT INTO threads(id, workspace_id, repo, worktree, title, provider, status, created_at, updated_at)
          SELECT name, workspace_id, repo, worktree, name, name, status, created_at, updated_at
          FROM threads CROSS JOIN agents WHERE id='search';
        INSERT INTO turns(id, thread_id, turn_index, status, started_at)
          SELECT 'turn-'||id, id, 1, 'completed', created_at FROM threads WHERE id IN ('claude','antigravity');
        INSERT INTO items(id, thread_id, turn_id, seq_order, kind, status, payload_json)
          SELECT t.id||i.id, t.id, 'turn-'||t.id, i.seq_order, i.kind, i.status, i.payload_json
          FROM threads t CROSS JOIN items i WHERE t.id IN ('claude','antigravity') AND i.thread_id='search';
      `,
    });

    const type = process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium;
    browser = await type.launch({ headless: true, executablePath: process.env.CHROMIUM_EXECUTABLE || undefined });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/api/agent/models", route => route.fulfill({ json: [] }));
    await page.route("**/api/agent/check-provider", route => route.fulfill({ json: { ready: false } }));
    await page.goto(preview.url);
    await page.request.post(`${preview.url}/api/settings/set`, { data: { patch: { themeMode: "light" } } });
    await page.waitForFunction(() => document.documentElement.classList.contains("light"));
    const markdownRoot = page.locator("[data-native-chat-scroll] .native-chat-markdown").last();
    await markdownRoot.getByRole("heading", { name: "Two columns" }).waitFor();
    const tables = markdownRoot.getByRole("table");
    assert.equal(await tables.count(), 3);
    const screenshots = process.env.REVIEW_SCREENSHOTS;
    if (screenshots) {
      await fs.mkdir(screenshots, { recursive: true });
      await tables.first().scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(screenshots, `chat-markdown-tables-${type.name()}-light.png`) });
    }

    const twoColumn = tables.nth(0);
    const firstHeader = twoColumn.locator("thead th").nth(0);
    const secondHeader = twoColumn.locator("thead th").nth(1);
    const secondCell = twoColumn.locator("tbody td").nth(1);
    const tableGeometry = await twoColumn.evaluate(table => {
      const wrapper = table.parentElement;
      const rect = table.getBoundingClientRect();
      return { tableWidth: rect.width, wrapperWidth: wrapper.clientWidth };
    });
    assert.ok(tableGeometry.tableWidth >= tableGeometry.wrapperWidth - 1, JSON.stringify(tableGeometry));
    assert.ok(["start", "left"].includes(await firstHeader.evaluate(el => getComputedStyle(el).textAlign)));
    assert.equal(await secondHeader.evaluate(el => getComputedStyle(el).textAlign), "right");
    assert.equal(await secondCell.evaluate(el => getComputedStyle(el).textAlign), "right");
    await twoColumn.locator(".katex").waitFor();

    const explicit = tables.nth(1);
    const alignments = await explicit.locator("thead th, tbody td").evaluateAll(cells =>
      cells.slice(0, 8).map(cell => getComputedStyle(cell).textAlign),
    );
    assert.deepEqual(alignments, ["left", "center", "right", "start", "left", "center", "right", "start"]);
    const unusualCell = explicit.locator("tbody tr").first().locator("td").nth(3);
    await unusualCell.locator("code", { hasText: "pipe|inside" }).waitFor();
    assert.match(await unusualCell.innerText(), /line one\nline two/);
    await unusualCell.getByRole("link", { name: /long link label/ }).waitFor();
    const outside = markdownRoot.getByText("Text after the table must remain outside it.");
    await outside.waitFor();
    assert.equal(await outside.evaluate(el => el.closest("table")), null);
    const code = markdownRoot.locator("pre code");
    await page.waitForFunction(() => document.querySelector(".native-chat-markdown pre code")?.innerText.includes("| this | remains | code |"));
    assert.match(await code.innerText(), /\| this \| remains \| code \|/);

    const tableStyle = await twoColumn.locator("thead th").first().evaluate(cell => {
      const style = getComputedStyle(cell);
      return { backgroundColor: style.backgroundColor, paddingTop: parseFloat(style.paddingTop), paddingBottom: parseFloat(style.paddingBottom) };
    });
    assert.notEqual(tableStyle.backgroundColor, "rgba(0, 0, 0, 0)");
    assert.ok(tableStyle.paddingTop > 0 && tableStyle.paddingBottom > 0, JSON.stringify(tableStyle));

    const wide = tables.nth(2);
    await page.setViewportSize({ width: 640, height: 900 });
    await wide.scrollIntoViewIfNeeded();
    const scrollMode = await wide.evaluate(table => {
      const wrapper = table.parentElement;
      const transcript = table.closest("[data-native-chat-scroll]");
      return {
        tableWidth: table.getBoundingClientRect().width,
        wrapperWidth: wrapper.clientWidth,
        wrapperScrollWidth: wrapper.scrollWidth,
        canScrollX: getComputedStyle(wrapper).overflowX,
        transcriptOverflow: transcript.scrollWidth - transcript.clientWidth,
      };
    });
    assert.ok(scrollMode.tableWidth > scrollMode.wrapperWidth, JSON.stringify(scrollMode));
    assert.ok(scrollMode.wrapperScrollWidth > scrollMode.wrapperWidth, JSON.stringify(scrollMode));
    assert.ok(scrollMode.transcriptOverflow <= 1, JSON.stringify(scrollMode));
    assert.equal(scrollMode.canScrollX, "auto");
    await wide.evaluate(table => { table.parentElement.scrollLeft = table.parentElement.scrollWidth; });
    const wideHandle = await wide.elementHandle();
    await page.waitForFunction(table => table?.parentElement.scrollLeft > 0, wideHandle);
    const afterHorizontalScroll = await page.locator("[data-native-chat-scroll]").evaluate(el => el.scrollLeft);
    assert.equal(afterHorizontalScroll, 0);
    await page.mouse.wheel(0, 200);
    await page.waitForFunction(() => document.querySelector("[data-native-chat-scroll]").scrollTop > 0);

    if (screenshots) {
      await wide.scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(screenshots, `chat-markdown-tables-${type.name()}-narrow-light.png`) });
    }

    await page.evaluate(() => document.querySelector("[data-native-chat-scroll]").scrollTo({ top: 0 }));
    await page.request.post(`${preview.url}/api/settings/set`, { data: { patch: { themeMode: "dark" } } });
    await page.waitForFunction(() => document.documentElement.classList.contains("dark"));
    const darkStyle = await twoColumn.locator("thead th").first().evaluate(cell => getComputedStyle(cell).backgroundColor);
    assert.notEqual(darkStyle, tableStyle.backgroundColor);
    if (screenshots) {
      await page.setViewportSize({ width: 1440, height: 1100 });
      await twoColumn.scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(screenshots, `chat-markdown-tables-${type.name()}-dark.png`) });
    }
    for (const provider of ["claude", "antigravity"]) {
      await page.goto(preview.url + "/#screen=workspaces&ws=pagination&tab=chat:" + provider);
      const response = page.locator(`[data-native-chat-message-id="${provider}continuation"]:not([data-parked] *, .chat-layer[inert] *):visible`);
      await response.getByText("Total", { exact: true }).waitFor();
      assert.equal(await response.getByRole("table").count(), 3);
      assert.equal(await response.locator("table").first().locator("tbody tr").count(), 2);
      assert.equal(await response.locator("tbody td").nth(1).textContent(), "42");
    }
    assert.deepEqual(errors, []);
    console.log(`Chat Markdown tables smoke passed in ${type.name()}`);
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch(error => { console.error(error); process.exitCode = 1; });
