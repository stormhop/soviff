const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { openChat, post } = require("./lib/workspace-smoke.cjs");
const playwright = require(process.env.PLAYWRIGHT_MODULE || "playwright");

function makePdf() {
  const content = "BT /F1 18 Tf 32 90 Td (Kurlo Flows PDF) Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 240 160] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (let index = 0; index < objects.length; index++) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return pdf;
}

async function smoke() {
  const preview = await startTempPreview("soviff-chat-provider-markup-");
  const { dir, url } = preview;
  const repo = path.join(dir, "project");
  const scenario = path.join(dir, "scenario.jsonl");
  const binary = path.join(dir, "fakeagent");
  const externalDir = path.join(dir, "База знаний");
  const pdfPath = path.join(externalDir, "Kurlo Flows.pdf");
  const htmlPath = path.join(externalDir, "Kurlo Flows.html");
  let browser, page;
  const shot = async name => {
    if (!process.env.REVIEW_SCREENSHOTS) return;
    await fs.mkdir(process.env.REVIEW_SCREENSHOTS, { recursive: true });
    await page.screenshot({ path: path.join(process.env.REVIEW_SCREENSHOTS, name + ".png"), animations: "disabled" });
  };
  try {
    await fs.mkdir(repo);
    execFileSync("git", ["init", "-qb", "main", repo]);
    await fs.mkdir(externalDir);
    await fs.writeFile(path.join(repo, "README.md"), "# Test\nSecond\nThird\n");
    await fs.writeFile(pdfPath, makePdf());
    await fs.writeFile(htmlPath, "<h1>Flows</h1>");
    await fs.writeFile(path.join(repo, "preview.HTM"), "<h1>Preview</h1>");
    execFileSync("go", ["build", "-o", binary, "./cmd/fakeagent"], { cwd: "apps/desktop" });
    const chartPath = path.join(externalDir, "wait chart.html");
    await fs.writeFile(chartPath, `<div id="wait-chart" class="card" style="height:220px"><button class="btn">Ожидание</button><output></output></div><script>document.querySelector("#wait-chart button").onclick = () => { let access = "isolated"; try { access = parent.document.title; } catch {} document.querySelector("output").textContent = access; }</script>`);
    const marker = `\uE200visualize\uE202${JSON.stringify({ path: chartPath, mode: "wide" })}\uE201`;
    const responseText = `### Материалы\n\n${marker}\n\nPDF-альбом с кликабельным оглавлением и пояснениями к каждому экрану.\n\n:codex-file-citation{path="${pdfPath}" purpose="output"}\n\n[Открыть интерактивный прототип](<${htmlPath}>) · [HTM](./preview.HTM?mode=test#demo) · [XHTML](page.xhtml)\n\n[README](README.md:2)\n\n[Code](file://${path.join(repo, "README.md")}#L2-L3)\n\n<oai-mem-citation>\n<citation_entries>\nMEMORY.md:10-14|note=[Project conventions]\n</citation_entries>\n<rollout_ids>\ninternal-id\n</rollout_ids>\n</oai-mem-citation>`;
    const split = responseText.indexOf("Kurlo Flows.pdf");
    await fs.writeFile(scenario, [responseText.slice(0, split), responseText.slice(split)]
      .map(text => JSON.stringify({ op: "text_delta", text })).join("\n") + "\n");
    await post(url, "agent/configure", { agent: { providers: [{ id: "fake", name: "Test", kind: "fake", model: "fake-pro", binary, scenario }] } });
    await post(url, "settings/set", { patch: { uiLanguage: "ru", themeMode: "dark" } });
    browser = await playwright[process.env.REVIEW_BROWSER || "chromium"].launch();
    page = await browser.newPage({ locale: "ru", viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message + "\n" + error.stack));
    const { composer, thread, workspace } = await openChat(page, url, repo, { provider: "fake" });
    await composer.and(page.locator('[contenteditable="true"]')).waitFor();
    await composer.fill("Покажи материалы");
    await Promise.all([page.waitForResponse("**/api/thread/send"), page.getByRole("button", { name: "Отправить", exact: true }).click()]);
    const answer = page.locator("[data-native-chat-message-author='agent']").filter({ hasText: "Материалы" }).last();
    const citation = answer.locator(".md-link", { hasText: "Kurlo Flows.pdf" });
    const check = async () => {
      await citation.waitFor();
      await answer.getByRole("button", { name: "README", exact: true }).waitFor();
      await answer.getByRole("button", { name: "Code", exact: true }).waitFor();
      await answer.getByText("Источники из памяти", { exact: true }).waitFor();
      assert.doesNotMatch(await answer.innerText(), /codex-file-citation|purpose=|oai-mem|internal-id/);
    };
    await check();
    const chart = answer.locator("iframe[data-chat-visualization]");
    const chartButton = answer.frameLocator("iframe[data-chat-visualization]").getByRole("button", { name: "Ожидание" });
    await chartButton.click();
    await answer.frameLocator("iframe[data-chat-visualization]").getByText("isolated", { exact: true }).waitFor();
    await page.waitForFunction(() => document.querySelector("iframe[data-chat-visualization]").clientHeight === 220);
    assert.equal(await chart.getAttribute("sandbox"), "allow-scripts");
    assert.doesNotMatch(await answer.innerText(), /visualize|wait chart/);
    await shot("provider-markup-dark");
    const menu = page.getByRole("menu", { name: "Действия со ссылкой" });
    const prototype = answer.getByRole("button", { name: "Открыть интерактивный прототип" });
    const select = async (from, to) => {
      const box = await prototype.boundingBox();
      const y = box.y + box.height / 2;
      await page.evaluate(() => getSelection().removeAllRanges());
      await page.mouse.move(box.x + from * box.width, y);
      await page.mouse.down();
      await page.mouse.move(box.x + to * box.width, y, { steps: 6 });
      await page.mouse.up();
      return page.evaluate(() => getSelection().toString());
    };
    assert.match(await select(0.2, 0.8), /^\S.*интерактивный/, "text inside a file link must be selectable");
    assert.equal(await menu.count(), 0, "selecting a link must not open it");
    assert.match(await select(0.2, 1.1), /интерактивный прототип.*·/);
    await page.evaluate(() => getSelection().removeAllRanges());
    await prototype.press("Enter");
    await menu.waitFor();
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "detached" });
    const system = menu.getByRole("menuitem", { name: /^Системный браузер/ });
    const editor = menu.getByRole("menuitem", { name: /^Открыть в редакторе/ });
    await page.route("**/api/system/open-file", route => route.fulfill({ json: true }));
    const openBrowser = async (click, file) => {
      const [request] = await Promise.all([page.waitForRequest("**/api/system/open-file"), click()]);
      const data = request.postDataJSON();
      assert.equal(data.text, "browser");
      assert.equal(data.repo, workspace.path);
      assert.equal(decodeURIComponent(data.path), file);
    };
    await prototype.click();
    await menu.getByText(htmlPath, { exact: true }).waitFor();
    await menu.getByRole("menuitem", { name: "Скопировать путь к файлу" }).waitFor();
    await menu.getByRole("menuitem", { name: /Показать в/ }).waitFor();
    await editor.waitFor();
    await shot("html-link-dark");
    await openBrowser(() => system.click(), htmlPath);
    const mod = await page.evaluate(() => document.documentElement.dataset.os === "mac" ? "Meta" : "Control");
    const relative = answer.getByRole("button", { name: "HTM", exact: true });
    await openBrowser(() => relative.click({ modifiers: [mod] }), "./preview.HTM?mode=test#demo");
    await relative.click({ modifiers: [mod, "Shift"] });
    await page.locator(".file-editor:visible .view-line").filter({ hasText: "Preview" }).first().waitFor();
    await page.getByRole("tab", { name: thread.title, exact: true }).click();
    await answer.getByRole("button", { name: "XHTML", exact: true }).click();
    await menu.getByRole("menuitem", { name: /^Открыть файл/ }).waitFor();
    assert.equal(await system.count(), 0);
    await page.keyboard.press("Escape");
    await post(url, "settings/set", { patch: { themeMode: "light", uiLanguage: "ru" } });
    await page.waitForFunction(() => document.documentElement.classList.contains("light"));
    await shot("provider-markup-light");
    await prototype.click({ button: "right" });
    await system.waitFor();
    await shot("html-link-light");
    await editor.click();
    await page.locator(".file-editor:visible .view-line").filter({ hasText: "Flows" }).first().waitFor();
    await page.getByRole("tab", { name: thread.title, exact: true }).click();
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=";
    const image = JSON.stringify({ text: "", attachments: [{ kind: "image", content: png, mimeType: "image/png" }] });
    execFileSync("sqlite3", [path.join(preview.state, "soviff.db")], {
      input: `
        PRAGMA trusted_schema=ON;
        INSERT INTO items(id, thread_id, turn_id, seq_order, kind, status, payload_json)
          SELECT 'commentary', thread_id, turn_id, seq_order-1, kind, status, '{"phase":"commentary","text":"Checking documents"}'
          FROM items WHERE thread_id='${thread.id}' AND kind='assistant_message' ORDER BY seq_order DESC LIMIT 1;
        INSERT INTO items(id, thread_id, turn_id, seq_order, kind, status, payload_json)
          SELECT 'generated', thread_id, turn_id, seq_order+1, kind, status, '${image}'
          FROM items WHERE thread_id='${thread.id}' AND kind='assistant_message' ORDER BY seq_order DESC LIMIT 1;
      `,
    });
    await page.reload();
    await check();
    const thumbnail = page.locator("[data-native-chat-message-author='agent'] [data-chat-image]");
    assert.equal(await page.getByText("Checking documents", { exact: true }).isVisible(), false);
    await page.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", { value: { writeText: async text => { window.copied = text; } } });
    });
    const final = page.locator("[data-native-chat-message-author='agent']").filter({ has: page.locator("[data-chat-image]") });
    await final.getByRole("button", { name: "Копировать", exact: true }).click();
    const copied = await page.evaluate(() => window.copied);
    assert.match(copied, /\[Kurlo Flows\.pdf\]\(/);
    assert.doesNotMatch(copied, /codex-file-citation|Checking documents|oai-mem|internal-id/);
    await thumbnail.click();
    await page.waitForFunction(() => document.querySelector("[data-chat-image-viewer] img")?.naturalWidth === 1);
    await page.keyboard.press("Escape");
    await page.locator("[data-chat-image-viewer]").waitFor({ state: "detached" });
    await citation.click({ button: "right" });
    await page.getByRole("menuitem", { name: /^Открыть файл/ }).click();
    await page.locator(".file-editor:visible .pdf-viewer-scroll").waitFor();
    await page.locator(".file-editor:visible .pdf-viewer-scroll .page[data-loaded] .textLayer").getByText("Kurlo Flows PDF", { exact: true }).waitFor();
    await shot("provider-pdf");
    assert.deepEqual(errors, []);
    console.log("Provider citations, HTML browser and editor actions, restored transcript and external PDF opening passed");
  } catch (error) {
    if (page) await shot("provider-markup-failure").catch(() => {});
    throw error;
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch(error => { console.error(error); process.exitCode = 1; });
