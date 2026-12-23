const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-project-groups-", process.env, { fixture: "demo" });
  const shots = process.env.SMOKE_SHOTS;
  let browser;
  try {
    browser = await (process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium).launch();
    const page = await browser.newPage({ viewport: { width: 1100, height: 760 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(7000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const shot = async (name) => {
      if (!shots) return;
      await fs.mkdir(shots, { recursive: true });
      await page.screenshot({ path: path.join(shots, "groups-" + name + ".png"), clip: { x: 0, y: 0, width: 1100, height: 760 } });
    };
    const post = async (route, data) => {
      const response = await page.request.post(preview.url + "/api/" + route, { data });
      assert.ok(response.ok(), await response.text());
      return response.json();
    };
    const groupOf = async (id) => (await post("projects/list", {})).find((project) => project.id === id).projectGroupName ?? "";
    const until = async (id, name) => {
      const deadline = Date.now() + 5000;
      while (await groupOf(id) !== name) {
        assert.ok(Date.now() < deadline, id + " must be in the group " + JSON.stringify(name));
        await page.waitForTimeout(50);
      }
    };
    await post("settings/set", { patch: {
      onboarding: { done: true }, uiLanguage: "en", themeMode: "dark",
      spaces: [{ id: "work", name: "Work", color: "green", icon: "briefcase" }],
    } });
    await page.goto(preview.url);
    const side = page.locator(".ws-sidebar");
    const project = (name) => side.locator(".ws-project").filter({ hasText: name });
    const group = (name) => side.locator(".ws-group").filter({ hasText: name });
    const option = (name) => page.getByRole("menuitem", { name, exact: true });
    const dialog = page.getByRole("dialog");
    await project("Atlas").waitFor();
    const collapse = project("Atlas").locator(".ws-project-title");
    if (await collapse.getAttribute("aria-expanded") === "true") await collapse.click();

    await project("Beacon").click({ button: "right" });
    await option("Project Group").click();
    await option("New group from project…").click();
    await dialog.getByLabel("Group name").fill("Backend");
    assert.equal(await dialog.getByRole("checkbox", { name: "Beacon" }).getAttribute("aria-checked"), "true");
    await dialog.getByRole("button", { name: "Create group" }).click();
    await dialog.waitFor({ state: "detached" });
    await group("Backend").waitFor();

    const drag = async (name, locator, at, picture) => {
      const from = await project(name).boundingBox();
      await page.mouse.move(from.x + 60, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(from.x + 60, from.y + from.height / 2 + 9, { steps: 3 });
      const to = await locator.boundingBox();
      await page.mouse.move(from.x + 60, to.y + to.height * at, { steps: 12 });
      await page.waitForTimeout(80);
      if (picture) await shot(picture);
      await page.mouse.up();
      await page.mouse.move(700, 300);
      await page.waitForTimeout(100);
    };
    await drag("Harbor", group("Backend"), 0.6, "into");
    await until("harbor", "Backend");
    await side.getByRole("button", { name: "Backend · 2", exact: true }).waitFor();
    await drag("Atlas", project("Harbor"), 0.3, "between");
    await until("atlas", "Backend");
    await side.getByRole("button", { name: "Backend · 3", exact: true }).waitFor();
    await drag("Harbor", project("Harbor"), 2.2, "out-below");
    await until("harbor", "");
    await side.getByRole("button", { name: "Backend · 2", exact: true }).waitFor();
    await drag("Atlas", group("Backend"), 0.1, "out-above");
    await until("atlas", "");
    await side.getByRole("button", { name: "Backend · 1", exact: true }).waitFor();
    await drag("Beacon", group("Backend"), 0.6);
    assert.equal(await groupOf("beacon"), "Backend");
    await group("Backend").locator(".ws-group-title").click();
    await project("Beacon").waitFor({ state: "detached" });
    await drag("Harbor", group("Backend"), 0.6, "into-collapsed");
    await until("harbor", "Backend");
    await group("Backend").locator(".ws-group-title").click();

    for (const row of [project("Beacon"), group("Backend")]) {
      const box = await row.boundingBox();
      const x = box.x + 60, y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      const look = () => row.evaluate((el) => {
        const more = el.querySelector(".ws-project-more, .ws-group-more");
        return [el.matches(":hover"), getComputedStyle(el).backgroundColor, more.getBoundingClientRect().left];
      });
      const before = await look();
      await page.mouse.click(x, y, { button: "right" });
      const menu = page.getByRole("menu");
      await menu.waitFor();
      assert.deepEqual(await look(), before, "opening the menu must not change the row");
      await menu.evaluate((el) => { el.dataset.kept = "true"; });
      await page.mouse.click(x, y, { button: "right" });
      await page.waitForTimeout(250);
      assert.equal(await menu.getAttribute("data-kept"), "true", "a second right click must keep the menu open");
      await page.keyboard.press("Escape");
      await menu.waitFor({ state: "detached" });
      assert.deepEqual(await look(), before, "closing the menu must not change the row");
    }
    await group("Backend").click({ button: "right" });
    await shot("menu");
    await option("Name and projects…").click();
    await dialog.getByLabel("Group name").fill("Services");
    await dialog.getByRole("checkbox", { name: "Harbor" }).click();
    await dialog.getByRole("checkbox", { name: "Atlas" }).click();
    await shot("dialog");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    await until("atlas", "Services");
    await until("beacon", "Services");
    await until("harbor", "");

    await group("Services").hover();
    await group("Services").getByRole("button", { name: "Actions for Services" }).click();
    await option("Move to space").click();
    await option("Work").click();
    await side.getByRole("button", { name: "Work · 2", exact: true }).waitFor();
    const list = await post("projects/list", {});
    assert.deepEqual(list.filter((item) => item.spaceId === "work").map((item) => item.id).sort(), ["atlas", "beacon"]);

    await group("Services").click({ button: "right" });
    await option("Ungroup").click();
    await group("Services").waitFor({ state: "detached" });
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await side.getByRole("button", { name: "Services · 2", exact: true }).waitFor();
    assert.equal(await groupOf("harbor"), "");

    await side.getByRole("button", { name: "Work · 2", exact: true }).click({ button: "right" });
    await option("Show only this space").click();
    await project("Harbor").waitFor({ state: "detached" });
    const native = await side.locator(".ws-scroll").evaluate((el) =>
      el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
    assert.equal(native, false, "the browser menu must not open in the sidebar");

    await post("settings/set", { patch: { uiLanguage: "ru", themeMode: "light" } });
    await page.reload();
    await group("Services").click({ button: "right" });
    await shot("menu-ru");
    await option("Название и проекты…").click();
    await dialog.waitFor();
    await shot("dialog-ru");
    assert.deepEqual(errors, []);
    console.log("Project groups: dragging, editing, moving, removing and undo passed");
  } catch (error) {
    if (browser) await browser.contexts()[0]?.pages()[0]?.screenshot({ path: path.join(shots || preview.dir, "failure.png") }).catch(() => {});
    throw error;
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
