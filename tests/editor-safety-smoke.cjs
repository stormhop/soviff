const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { openChat, post } = require("./lib/workspace-smoke.cjs");
const playwright = require(process.env.PLAYWRIGHT_MODULE || "playwright");

async function smoke() {
  const preview = await startTempPreview("soviff-editor-safety-");
  const { dir, url } = preview;
  const repo = path.join(dir, "project");
  const file = (name) => path.join(repo, name);
  const read = (name) => fs.readFile(file(name), "utf8");
  const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });
  let browser, page;
  const shot = async (name) => {
    if (process.env.REVIEW_SCREENSHOTS)
      await page.screenshot({ path: path.join(process.env.REVIEW_SCREENSHOTS, name + ".png"), animations: "disabled" });
  };
  try {
    await fs.mkdir(repo);
    git("init", "-qb", "main");
    git("config", "user.name", "Soviff");
    git("config", "user.email", "releases@soviff.dev");
    const files = {
      "unicode.md": "# Test\n\nStart\n",
      "manual.md": "# Test\n\nOne line\n",
      "auto.md": "# Test\n\nAutosave\n",
      "note.md": "# Intro\n\n<!-- keep -->\n\nEdit here\n",
      "panel.mdx": "import Panel from './Panel'\n\n<Panel level={2}>Welcome</Panel>\n",
      "first.txt": "original\n",
      "other.txt": "other\n",
    };
    for (const [name, text] of Object.entries(files)) await fs.writeFile(file(name), text);
    git("add", ".");
    git("commit", "-qm", "Initial files");
    browser = await playwright[process.env.REVIEW_BROWSER || "chromium"].launch();
    page = await browser.newPage({ locale: "en-US", viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await post(url, "settings/set", { patch: { editorAutoSave: false, markdownView: "Rich" } });
    await openChat(page, url, repo);
    const side = page.getByRole("complementary", { name: "Right sidebar" });
    const button = (parent, name) => parent.getByRole("button", { name, exact: true });
    const editor = page.locator(".file-editor:visible");
    const row = (name) => side.locator(".rs-row").filter({ hasText: name }).first();
    const open = async (name) => {
      await row(name).click();
      await button(editor, "Copy path " + name).waitFor();
    };
    const type = async (text) => {
      await page.keyboard.press("Meta+ArrowDown");
      await page.keyboard.type(text);
    };
    const save = async () => {
      await button(editor, "Save").waitFor();
      await page.keyboard.press("Meta+s");
      await button(editor, "Save").waitFor({ state: "hidden" });
    };
    await button(side, "Files").click();
    await open("manual.md");
    const rich = editor.locator(".rich-markdown-editor");
    await rich.getByText("One line").click();
    await type(" EDIT");
    await button(editor, "Save").waitFor();
    await shot("rich-dirty");
    await button(page, "Close manual.md").click();
    await page.getByText("Discard unsaved changes?").waitFor();
    await button(page, "Cancel").click();
    await rich.getByText("One line EDIT").click();
    await save();
    assert.match(await read("manual.md"), /One line EDIT/);
    await button(editor, "Source").click();
    await editor.locator(".view-line").filter({ hasText: "EDIT" }).first().waitFor();
    await button(page, "Close manual.md").click();
    await open("unicode.md");
    await rich.getByText("Start").click();
    await page.keyboard.press("Meta+ArrowDown");
    await page.keyboard.insertText("Кириллица 🎈");
    await save();
    assert.match(await read("unicode.md"), /Кириллица 🎈/);
    for (const name of ["note.md", "panel.mdx"]) {
      await open(name);
      await editor.getByText(/Rich editing is unavailable/).waitFor();
      assert.equal(await button(editor, "Rich").count(), 0);
      await editor.locator(".view-line").first().click();
      await type("Added");
      await save();
      assert.equal(await read(name), files[name] + "Added");
      await shot(name + "-source");
    }
    await open("first.txt");
    await editor.locator(".view-line").first().click();
    await type("LOCAL");
    const rename = async () => {
      await row("first.txt").click({ button: "right" });
      await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
      await side.getByLabel("File path").fill("second.txt");
      await button(side, "Save").click();
    };
    await rename();
    await side.getByRole("alert").filter({ hasText: "Save unsaved changes" }).waitFor();
    assert.equal(await read("first.txt"), files["first.txt"]);
    await shot("rename-blocked");
    await button(side, "Cancel").click();
    await button(editor, "Save").click();
    await button(editor, "Save").waitFor({ state: "hidden" });
    await rename();
    await button(editor, "Copy path second.txt").waitFor();
    await page.getByRole("tab", { name: "second.txt", exact: true }).waitFor();
    await editor.locator(".view-line").filter({ hasText: "LOCAL" }).click();
    await type(" UPDATED");
    await save();
    assert.equal(await read("second.txt"), "original\nLOCAL UPDATED");
    await assert.rejects(read("first.txt"), { code: "ENOENT" });
    await shot("renamed");
    await post(url, "settings/set", { patch: { editorAutoSave: true, editorAutoSaveDelayMs: 200 } });
    await page.reload();
    await row("auto.md").waitFor();
    await open("auto.md");
    await rich.getByText("Autosave").click();
    const written = page.waitForResponse((response) => response.url().endsWith("/api/fs/write") && response.ok());
    await type(" EDIT");
    await written;
    assert.match(await read("auto.md"), /Autosave EDIT/);
    assert.deepEqual(errors, []);
    console.log("Rich typing, save, autosave, markup protection and rename passed");
  } catch (error) {
    if (page) await shot("failure");
    throw error;
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch((error) => { console.error(error); process.exitCode = 1; });
