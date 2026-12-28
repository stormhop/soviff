const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { openChat, post } = require("./lib/workspace-smoke.cjs");
const playwright = require(process.env.PLAYWRIGHT_MODULE || "playwright");

async function smoke() {
  const preview = await startTempPreview("soviff-attachment-safety-");
  const { dir, url } = preview;
  const repo = path.join(dir, "project");
  const scenario = path.join(dir, "scenario.jsonl");
  const binary = path.join(dir, "fakeagent");
  let browser, page;
  const shot = async name => {
    if (process.env.REVIEW_SCREENSHOTS)
      await page.screenshot({ path: path.join(process.env.REVIEW_SCREENSHOTS, name + ".png"), animations: "disabled" });
  };
  try {
    execFileSync("git", ["init", "-qb", "main", repo]);
    execFileSync("go", ["build", "-o", binary, "./cmd/fakeagent"], { cwd: "apps/desktop" });
    await fs.writeFile(scenario, JSON.stringify({ op: "text_delta", text: "Received" }) + "\n");
    await post(url, "agent/configure", {
      agent: { providers: [{ id: "fake", name: "Test", kind: "fake", model: "fake-pro", binary, scenario }] },
    });
    browser = await playwright[process.env.REVIEW_BROWSER || "chromium"].launch();
    page = await browser.newPage({ locale: "en-US", viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(10000);
    const errors = [], sent = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("request", r => {
      if (r.url().endsWith("/api/thread/send")) sent.push(r.postDataJSON());
    });
    const { workspace, thread, composer, route } = await openChat(page, url, repo, { provider: "fake" });
    const button = name => page.getByRole("button", { name, exact: true });
    const send = button("Send");
    const attach = async files => {
      const [chooser] = await Promise.all([page.waitForEvent("filechooser"), button("Attach file").click()]);
      await chooser.setFiles(files);
    };
    const submit = async () => {
      const [r] = await Promise.all([page.waitForResponse("**/api/thread/send"), send.click()]);
      assert.ok(r.ok(), await r.text());
      await send.waitFor();
      await page.getByText("Received", { exact: true }).last().waitFor();
    };
    await composer.fill("Compare configs");
    for (const folder of ["client", "server"]) {
      await fs.mkdir(path.join(dir, folder));
      const file = path.join(dir, folder, "config.json");
      await fs.writeFile(file, JSON.stringify({ folder }));
      await attach(file);
      await composer.locator("[data-native-chat-file-reference]").nth(folder === "client" ? 0 : 1).waitFor();
    }
    await shot("same-name");
    await submit();
    assert.deepEqual(sent[0].attachments.map(a => JSON.parse(a.content).folder), ["client", "server"]);
    assert.equal(new Set(sent[0].attachments.map(a => a.path)).size, 2);

    const other = await post(url, "chat/create", { workspaceId: workspace.id, provider: "fake", title: "Other" });
    const otherRoute = url + "/#screen=workspaces&ws=" + workspace.id + "&tab=chat:" + other.id;
    await composer.fill("Inspect report");
    await page.evaluate(() => {
      const call = window.fetch;
      window.fetch = async (...args) => {
        const response = await call(...args);
        if (String(args[0]).includes("/api/chat/attachment?"))
          await new Promise(resolve => { window.releaseUpload = resolve; });
        return response;
      };
    });
    const report = path.join(dir, "report.log");
    await fs.writeFile(report, "x".repeat(80000));
    await attach(report);
    await page.waitForFunction(() => !!window.releaseUpload);
    await page.getByText("Attaching files…").waitFor();
    await shot("uploading");
    assert.ok(await send.isDisabled());
    await composer.press("Enter");
    await page.goto(otherRoute);
    await page.getByRole("tab", { name: "Other", selected: true }).waitFor();
    await composer.fill("Separate draft");
    assert.ok(await send.isEnabled());
    assert.equal(sent.length, 1);
    await page.evaluate(() => window.releaseUpload());
    await page.goto(route);
    await page.getByRole("tab", { name: thread.title, selected: true }).waitFor();
    await composer.getByText("report.log", { exact: true }).first().waitFor();
    await submit();
    assert.equal(sent[1].attachments.length, 1);
    assert.equal(sent[1].attachments[0].label, "report.log");
    assert.equal((await fs.stat(sent[1].attachments[0].path)).size, 80000);

    await composer.fill("Before images");
    const photos = [];
    for (let i = 1; i <= 16; i++) {
      const photo = path.join(dir, "view-" + i + ".png");
      await fs.copyFile("apps/desktop/packaging/icon.png", photo);
      photos.push(photo);
    }
    await attach(photos);
    const images = page.getByRole("button", { name: /^Preview view-/ });
    await images.nth(15).waitFor();
    await composer.click();
    await page.keyboard.press("Meta+ArrowDown");
    await page.keyboard.type("Keep this edit");
    await shot("draft");
    await page.reload();
    await images.nth(15).waitFor();
    assert.match(await composer.innerText(), /Keep this edit/);
    await shot("restored");
    await button("Remove attachment view-1.png").click();
    await page.reload();
    await images.nth(14).waitFor();
    assert.equal(await images.count(), 15);
    assert.equal(await button("Preview view-1.png").count(), 0);
    await submit();
    assert.equal(sent[2].attachments.length, 15);
    assert.ok(sent[2].attachments.every(a => a.kind === "image" && a.content.startsWith("iVBOR")));
    await page.reload();
    await composer.and(page.locator('[contenteditable="true"]')).waitFor();
    assert.equal(await images.count(), 0);
    assert.equal((await composer.innerText()).trim(), "");
    const largeImage = {
      name: "large.png",
      mimeType: "image/png",
      buffer: Buffer.concat([await fs.readFile(photos[0]), Buffer.alloc(4 * 1024 * 1024)]),
    };
    await composer.fill("Before a large image");
    await attach(largeImage);
    await button("Preview large.png").waitFor();
    await composer.click();
    await page.keyboard.press("Meta+ArrowDown");
    await page.keyboard.type("After a large image");
    await page.reload();
    await button("Preview large.png").waitFor();
    assert.match(await composer.innerText(), /After a large image/);
    await shot("large-restored");
    await page.evaluate(() => new Promise((resolve, reject) => {
      const request = indexedDB.open("soviff-chat-drafts");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction("attachments", "readwrite");
        tx.objectStore("attachments").clear();
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onabort = () => reject(tx.error);
      };
    }));
    await page.reload();
    await page.getByText(/Could not restore large.png/).waitFor();
    assert.ok(await send.isDisabled());
    await composer.press("Enter");
    assert.equal(sent.length, 3);
    await button("Remove attachment large.png").click();
    assert.ok(await send.isEnabled());
    assert.match(await composer.innerText(), /After a large image/);
    assert.deepEqual(errors, []);
    console.log("Same-name files, pending upload isolation, draft reload, removal and send passed");
  } catch (error) {
    if (page) await shot("failure");
    throw error;
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch((error) => { console.error(error); process.exitCode = 1; });
