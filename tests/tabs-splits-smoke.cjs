const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { once } = require("node:events");
const { execFileSync, spawn } = require("node:child_process");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
async function smoke() {
  const preview = await startTempPreview("hunklo-tabs-");
  let browser, restarted;
  try {
    const repo = path.join(preview.dir, "notebook");
    execFileSync("git", ["init", "-q", repo]);
    await fs.writeFile(path.join(repo, "README.md"), "# Notebook\n");
    browser = await chromium.launch();
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });
    page.setDefaultTimeout(7500);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const post = async (op, data) => {
      const r = await page.request.post(preview.url + "/api/" + op, { data });
      assert.equal(r.status(), 200, await r.text());
      return r.json();
    };
    const p = await post("project/add", { path: repo });
    const [w] = await post("workspaces/list", { projectId: p.id });
    const chat = async (title) =>
      (await post("chat/create", { workspaceId: w.id, title })).id;
    const first = await chat("Plan release"),
      second = await chat("Review changes");
    const url = (id) =>
      preview.url + "/#screen=workspaces&ws=" + w.id + "&tab=chat:" + id;
    await page.route("**/api/agent/providers", async (route) => {
      const response = await route.fetch();
      const providers = await response.json();
      await route.fulfill({ json: [...providers.filter(p => p.id !== "antigravity"), {
        id: "acp-existing", name: "Antigravity", binary: "/opt/bin/agy", kind: "acp", ready: true,
      }] });
    });
    await page.goto(url(first));
    await page.getByRole("tab", { name: "Plan release" }).waitFor();
    await page.goto(url(second));
    await page.getByRole("tab", { name: "Review changes" }).waitFor();
    const panes = page.locator("[data-tab-pane]");
    const shot = async (name, beforeCapture, afterCapture) => {
      if (!process.env.REVIEW_SCREENSHOTS) return;
      await fs.mkdir(process.env.REVIEW_SCREENSHOTS, { recursive: true });
      for (const [width, height] of [
        [1440, 900],
        [1180, 800],
      ]) {
        await page.setViewportSize({ width, height });
        for (const theme of ["light", "dark"]) {
          await page.evaluate((theme) => {
            document.documentElement.classList.toggle("dark", theme === "dark");
            document.documentElement.classList.toggle("light", theme === "light");
            document.documentElement.dataset.theme = theme;
          }, theme);
          if (beforeCapture) await beforeCapture();
          await page.screenshot({
            path: path.join(
              process.env.REVIEW_SCREENSHOTS,
              name + "-" + theme + "-" + width + ".png",
            ),
            animations: "disabled",
          });
          if (afterCapture) await afterCapture();
        }
      }
      await page.setViewportSize({ width: 1440, height: 900 });
    };
    await shot("one");
    await page.getByRole("button", { name: "New tab", exact: true }).last().click();
    const menuSearch = page.getByPlaceholder("Search files, URLs, agents…");
    const logo = page.getByRole("menuitem").filter({ hasText: "Antigravity" }).getByRole("img", { name: "Antigravity" });
    for (const query of ["", "anti"]) {
      await menuSearch.fill(query);
      await logo.waitFor();
      assert.equal(await logo.evaluate(async (img) => { await img.decode(); return img.naturalWidth; }), 64);
    }
    if (process.env.REVIEW_SCREENSHOTS) {
      await menuSearch.fill("");
      await page.getByRole("menu").screenshot({ path: path.join(process.env.REVIEW_SCREENSHOTS, "new-chat-agents.png") });
    }
    await menuSearch.press("Escape");
    const open = async (label) => {
      await page
        .getByRole("button", { name: "New tab", exact: true })
        .last()
        .click();
      if (label === "Working changes") {
        await page.keyboard.press("Escape");
        await page.evaluate(() => window.dispatchEvent(new CustomEvent("workspace-tab-command", { detail: "changes" })));
        return;
      }
      await page.getByRole("group", { name: "New tab actions" }).getByRole("button", { name: label, exact: true }).click();
    };
    await open("New Terminal");
    const terminal = page.locator('.workspace-tab[data-kind="terminal"] [role="tab"]');
    const dragTerminal = async () => {
      const source = await terminal.boundingBox(),
        box = await panes.first().boundingBox();
      await page.mouse.move(source.x + 12, source.y + 12);
      await page.mouse.down();
      await page.mouse.move(
        box.x + box.width * 0.92,
        box.y + box.height * 0.4,
        { steps: 10 },
      );
      await page
        .locator(".workspace-drop.horizontal[data-over=true]")
        .waitFor();
    };
    await shot("drag", dragTerminal, async () => {
      await page.keyboard.press("Escape");
      await page.mouse.up();
    });
    await dragTerminal();
    await page.mouse.up();
    await panes.nth(1).waitFor();
    const divider = page.getByRole("separator", { name: "Resize split" });
    await divider.focus();
    await divider.press("ArrowRight");
    assert.equal(await divider.getAttribute("aria-valuenow"), "55");
    await divider.dblclick({force: true});
    assert.equal(await divider.getAttribute("aria-valuenow"), "50");
    await shot("right");
    await open("Working changes");
    const diff = page.getByRole("tab", { name: "Working changes" });
    await diff.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Split down" }).click();
    await panes.nth(2).waitFor();
    await diff.click();
    await shot("nested");
    let saved;
    for (let attempt = 0; attempt < 80; attempt++) {
      saved = await post("workspace/layout/get", { workspaceId: w.id });
      if (
        saved?.groups.length === 3 &&
        saved.tabs.find(
          (t) =>
            t.id ===
            saved.groups.find((g) => g.id === saved.activeGroupId).activeTabId,
        )?.entityId === "diff:working"
      )
        break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.equal(
      saved.tabs.find(
        (t) =>
          t.id ===
          saved.groups.find((g) => g.id === saved.activeGroupId).activeTabId,
      ).entityId,
      "diff:working",
    );
    await page.goto("about:blank");
    const exited = once(preview.process, "exit");
    preview.process.kill("SIGTERM");
    await exited;
    restarted = spawn(
      path.join(preview.dir, "preview"),
      ["-listen", new URL(preview.url).host, "-state", preview.state],
      { cwd: path.resolve("apps/desktop"), stdio: "ignore" },
    );
    for (let i = 0; i < 100; i++) {
      try {
        if ((await fetch(preview.url)).ok) break;
      } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    await page.goto(preview.url);
    await panes.nth(2).waitFor();
    assert.equal(
      await page
        .locator('[data-focused="true"] [role="tab"][aria-selected="true"]')
        .innerText(),
      "Working changes",
    );
    assert.deepEqual(
      await post("workspace/layout/get", { workspaceId: w.id }),
      saved,
    );
    const left = panes.first();
    await left.getByRole("button", { name: "Pane actions" }).click();
    await page.getByRole("menuitem", { name: "Close split pane" }).click();
    await page.waitForFunction(
      () => document.querySelectorAll("[data-tab-pane]").length === 2,
    );
    await shot("down");
    await diff.click();
    await page.keyboard.press("Meta+w");
    await diff.waitFor({ state: "detached" });
    await page.keyboard.press("Meta+Shift+t");
    await diff.waitFor();
    await page.keyboard.press("Meta+t");
    await page.getByRole("group", { name: "New tab actions" }).getByRole("button", { name: "Open Markdown...", exact: true }).click();
    await page.getByRole("dialog", { name: "Open file" }).getByRole("option", { name: "README.md", exact: true }).click();
    const file = page.getByRole("tab", { name: "README.md" });
    assert.equal(await file.locator("..").getAttribute("data-preview"), "true");
    await file.dblclick();
    assert.equal(
      await file.locator("..").getAttribute("data-preview"),
      "false",
    );
    await file.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Blue", exact: true }).click();
    assert.equal(await file.locator("i").evaluate(el => el.style.backgroundColor), "rgb(59, 130, 246)");
    await file.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Change Title", exact: true }).click();
    const rename = page.getByRole("textbox", { name: "Rename tab README.md" });
    await rename.fill("Notes");
    await rename.press("Enter");
    const renamed = page.getByRole("tab", { name: "Notes", exact: true });
    await renamed.waitFor();
    await page.getByRole("button", { name: "Pane actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "New split", exact: true }).click();
    await panes.nth(1).waitFor();
    const previousGroup = await renamed.evaluate(el => el.closest("[data-tab-pane]").dataset.tabPane);
    await renamed.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Move to…" }).hover();
    await page.getByRole("menuitem", { name: /^Pane [0-9]+$/ }).first().click();
    assert.notEqual(await renamed.evaluate(el => el.closest("[data-tab-pane]").dataset.tabPane), previousGroup);
    const anotherRepo = path.join(preview.dir, "another");
    execFileSync("git", ["init", "-q", anotherRepo]);
    await fs.writeFile(path.join(anotherRepo, "hello.md"), "# Hello\n");
    const another = await post("project/add", { path: anotherRepo });
    const [other] = await post("workspaces/list", { projectId: another.id });
    await page.goto(preview.url + "/#screen=workspaces&ws=" + other.id);
    await page
      .locator('[data-workspace-layout="' + other.id + '"] .workspace-landing')
      .waitFor();
    assert.equal(await page.getByRole("tab").count(), 0);
    await page.keyboard.press("/");
    const search = page.getByPlaceholder("Search agents and files");
    assert.equal(await search.evaluate(el => el === document.activeElement), true);
    await search.fill("hello");
    await page.getByRole("option", { name: "hello.md" }).waitFor();
    await search.press("Enter");
    await page.getByRole("tab", { name: "hello.md", selected: true }).waitFor();
    await page.goto(preview.url + "/#screen=workspaces&ws=" + w.id);
    await renamed.waitFor();
    assert.equal(await renamed.getAttribute("aria-selected"), "true");

    const broken = structuredClone(saved);
    broken.root.first = { type: "leaf", groupId: "repaired" };
    broken.activeGroupId = "gone";
    broken.tabs[0].groupId = "missing";
    const repaired = await post("workspace/layout/set", {
      workspaceId: other.id,
      layout: broken,
    });
    assert.equal(repaired.activeGroupId, "repaired");
    assert.ok(
      repaired.tabs.every(
        (t) =>
          t.worktreeId === other.id &&
          repaired.groups.some(
            (g) => g.id === t.groupId && g.tabOrder.includes(t.id),
          ),
      ),
    );
    assert.deepEqual(
      await post("workspace/layout/get", { workspaceId: other.id }),
      repaired,
    );
    for (const operation of ["archive", "delete"]) {
      const title = "Temporary " + operation;
      const id = await chat(title);
      await page.goto(url(id));
      const tab = page.getByRole("tab", { name: title, exact: true });
      await tab.click({ button: "right" });
      const mutation = page.waitForResponse(r => r.url().endsWith("/api/thread/" + operation));
      await page.getByRole("menuitem", { name: operation === "archive" ? "Archive chat" : "Delete chat…" }).click();
      if (operation === "delete") await page.getByRole("dialog", { name: "Permanently delete this chat and its history?" }).getByRole("button", { name: "Delete", exact: true }).click();
      assert.equal((await mutation).status(), 200);
      await tab.waitFor({ state: "detached" });
    }
    assert.deepEqual(errors, []);
    console.log(
      "Tabs, nested drag split, SQLite restart and focus restore passed",
    );
  } finally {
    if (browser) await browser.close();
    if (restarted) {
      const exited = once(restarted, "exit");
      restarted.kill("SIGTERM");
      await exited;
    }
    await preview.close();
  }
}
smoke().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
