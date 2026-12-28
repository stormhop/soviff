const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs/promises");
const path = require("node:path");
const engines = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

const pixel = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

async function smoke() {
  const preview = await startTempPreview("soviff-image-paste-");
  let browser;
  try {
    const repo = path.join(preview.dir, "repo");
    await fs.mkdir(repo);
    execFileSync("git", ["-C", repo, "init", "-q"]);
    const post = async (route, data = {}) => {
      const response = await fetch(preview.url + "/api/" + route, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      if (!response.ok) throw new Error(route + " " + await response.text());
      return response.json();
    };
    await post("settings/set", { patch: { uiLanguage: "en", onboarding: { done: true } } });
    const project = await post("project/add", { path: repo });
    const [ws] = await post("workspaces/list", { projectId: project.id });
    browser = await engines[process.env.REVIEW_BROWSER || "webkit"].launch();
    for (const provider of ["antigravity", "codex"]) {
      const { id } = await post("chat/create", { workspaceId: ws.id, title: "Paste", provider });
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      page.setDefaultTimeout(8000);
      const uploads = [];
      page.on("request", (request) => { if (request.url().includes("/api/chat/attachment")) uploads.push(request.url()); });
      await page.goto(preview.url + "/#screen=workspaces&ws=" + ws.id + "&tab=chat:" + id);
      const editor = page.locator(`[data-chat-thread="${id}"] [data-native-chat-prompt-editor][contenteditable=true]`);
      await editor.click();
      await page.evaluate(() => {
        window.notices = 0;
        window.removed = 0;
        const thumbnail = (node) => node instanceof Element && (node.matches("[data-chat-image]") || node.querySelector("[data-chat-image]"));
        new MutationObserver((records) => {
          for (const record of records) {
            if ([...record.addedNodes].some((node) => node.textContent?.includes("Attaching files"))) window.notices++;
            if ([...record.removedNodes].some(thumbnail)) window.removed++;
          }
        }).observe(document.body, { childList: true, subtree: true });
      });
      await editor.evaluate((node, data) => {
        const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
        const transfer = new DataTransfer();
        transfer.items.add(new File([bytes], "image.png", { type: "image/png" }));
        const event = new Event("paste", { bubbles: true, cancelable: true });
        Object.defineProperty(event, "clipboardData", { value: transfer });
        node.dispatchEvent(event);
      }, pixel);
      await page.getByRole("button", { name: "Preview image.png" }).waitFor();
      await page.waitForTimeout(500);
      assert.deepEqual(await page.evaluate(() => [window.notices, window.removed]), [0, 0], provider + " preview flickers");
      assert.equal(await editor.innerText().then((text) => text.includes("chat-attachments")), false);
      assert.deepEqual(uploads, [], provider + " image was sent as a file");
      await page.close();
    }
    console.log("Composer image paste smoke passed");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch((error) => { console.error(error); process.exitCode = 1; });
