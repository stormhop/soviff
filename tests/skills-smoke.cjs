const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

const screenshots = process.env.SCREENSHOT_DIR;

async function smoke(engine) {
  const home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "soviff-skills-home-")));
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  delete env.CODEX_HOME;
  delete env.CLAUDE_CONFIG_DIR;
  const add = async (dir, name, description) => {
    await fs.mkdir(path.join(dir, name), { recursive: true });
    await fs.writeFile(path.join(dir, name, "SKILL.md"), `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n`);
  };
  await add(path.join(home, ".agents", "skills"), "review-go", "Review Go code before a pull request.");
  for (let i = 0; i < 70; i++)
    await add(path.join(home, ".codex", "plugins", "cache", "market", "templates", "1.0.0", "skills"), "template-" + i, "Create a document from template " + i + ".");
  const outside = path.join(home, "work");
  await add(outside, "linked", "A skill under development.");
  await fs.mkdir(path.join(home, ".claude", "skills"), { recursive: true });
  await fs.symlink(path.join(outside, "linked"), path.join(home, ".claude", "skills", "linked"), "junction");
  const root = path.join(home, "Beacon");
  await add(path.join(root, ".claude", "skills"), "release", "Prepare a Beacon release.");

  const preview = await startTempPreview("soviff-skills-", env);
  let browser;
  try {
    const post = async (name, data) => {
      const result = await fetch(preview.url + "/api/" + name, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      const body = await result.text();
      assert.equal(result.status, 200, body);
      return JSON.parse(body);
    };
    await post("settings/set", { patch: { uiLanguage: "en" } });
    await post("project/add", { path: root });
    browser = await engine.launch();
    const page = await browser.newPage({ viewport: { width: 1360, height: 800 } });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.setDefaultTimeout(9000);
    const shot = async (name) => {
      if (!screenshots) return;
      await page.waitForTimeout(350);
      await page.screenshot({ path: path.join(screenshots, engine.name() + "-" + name + ".png") });
    };
    await page.goto(preview.url + "/#screen=settings&sec=skills");
    const main = page.locator("[data-skills-settings]");
    const row = (name) => main.getByRole("button", { name, exact: true });
    const dialog = page.getByRole("dialog").filter({ hasNot: page.locator(".settings-layout") });
    await row("review-go").waitFor();
    await shot("list");
    assert.equal(await main.getByRole("button", { name: /^template-/ }).count(), 0);
    const plugins = main.getByRole("button", { name: /^Built in and from plugins/ });
    await plugins.click();
    assert.ok((await main.getByRole("button", { name: /^template-/ }).count()) >= 70);
    await plugins.click();
    await main.getByRole("heading", { name: "Projects" }).waitFor();
    await row("release").waitFor();

    await main.getByRole("button", { name: /^Sources/ }).click();
    await page.getByRole("list", { name: "Skill folders" }).getByText("Folder not found").first().waitFor();
    await shot("sources");
    await page.keyboard.press("Escape");

    await main.getByRole("searchbox").fill("template 69");
    await row("template-69").click();
    await dialog.getByText("Updated by its plugin or agent").waitFor();
    await dialog.locator('pre[aria-label="SKILL.md"]').filter({ hasText: "template-69" }).waitFor();
    await dialog.locator(":focus").waitFor();
    assert.equal(await dialog.getByRole("button", { name: "Edit" }).count(), 0);
    assert.equal(await dialog.getByRole("button", { name: "Delete" }).count(), 0);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    await main.getByRole("searchbox").fill("");

    await row("review-go").click();
    await shot("details");
    await dialog.getByRole("button", { name: "Edit" }).click();
    const editor = dialog.getByRole("textbox", { name: "SKILL.md" });
    const original = await editor.inputValue();
    await editor.fill("# broken");
    await dialog.getByRole("button", { name: "Save" }).click();
    await dialog.getByRole("alert").waitFor();
    await editor.fill(original.replace("before a pull request", "before a release"));
    assert.equal(await dialog.getByRole("alert").count(), 0);
    assert.ok((await editor.boundingBox()).height > 300);
    await shot("edit");
    await dialog.getByRole("button", { name: "Save" }).click();
    await dialog.getByText("Review Go code before a release.", { exact: true }).waitFor();
    assert.match(await fs.readFile(path.join(home, ".agents", "skills", "review-go", "SKILL.md"), "utf8"), /before a release/);
    await page.keyboard.press("Escape");

    await main.getByRole("button", { name: "New skill" }).click();
    await dialog.getByLabel("Name", { exact: true }).fill("changelog");
    await dialog.getByLabel("When to use").fill("Write changelog entries");
    await shot("new");
    await dialog.getByRole("button", { name: "Create" }).click();
    await row("changelog").waitFor();
    assert.match(await row("changelog").innerText(), /Claude Code, Codex/);
    await fs.access(path.join(home, ".claude", "skills", "changelog", "SKILL.md"));

    await main.getByRole("button", { name: "Install from link" }).click();
    await dialog.getByRole("textbox").fill("not a link");
    await dialog.getByRole("button", { name: "Find skills" }).click();
    await dialog.getByRole("alert").waitFor();
    await shot("install");
    await page.keyboard.press("Escape");

    await row("linked").click();
    await dialog.getByRole("button", { name: "Delete" }).click();
    await page.getByText("Delete skill “linked”?").waitFor();
    await shot("delete");
    await page.getByRole("dialog").last().getByRole("button", { name: "Delete" }).click();
    await row("linked").waitFor({ state: "detached" });
    await fs.access(path.join(outside, "linked", "SKILL.md"));

    await post("settings/set", { patch: { uiLanguage: "ru", themeMode: "light" } });
    await page.reload();
    await page.getByRole("heading", { name: "Навыки", exact: true }).waitFor();
    await row("review-go").waitFor();
    await shot("ru-list");
    await main.getByRole("button", { name: "Новый навык" }).click();
    await shot("ru-new");
    await page.keyboard.press("Escape");
    await post("settings/set", { patch: { themeMode: "dark" } });
    await page.reload();
    await row("review-go").click();
    await shot("ru-dark");
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 760, height: 600 });
    await shot("ru-narrow");
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await preview.close();
    await fs.rm(home, { recursive: true, force: true });
  }
}

(async () => {
  for (const engine of [chromium, webkit]) {
    await smoke(engine);
    console.log(engine.name() + ": skills smoke passed");
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
