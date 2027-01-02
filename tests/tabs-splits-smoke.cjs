const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { once } = require("node:events");
const { execFileSync, spawn } = require("node:child_process");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
async function smoke() {
  const preview = await startTempPreview("soviff-tabs-");
  let browser, restarted;
  try {
    const repo = path.join(preview.dir, "notebook");
    execFileSync("git", ["init", "-q", repo]);
    await fs.writeFile(path.join(repo, "README.md"), "# Notebook\n");
    browser = await (process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium).launch();
    const page = await browser.newPage({
      locale: "en-US",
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
    const firstChatTab = page.getByRole("tab", { name: "Plan release" });
    await firstChatTab.waitFor();
    await firstChatTab.dblclick();
    const chatRename = page.getByRole("textbox", { name: "Rename tab Plan release" });
    await chatRename.waitFor();
    if (process.env.REVIEW_SCREENSHOTS) {
      await fs.mkdir(process.env.REVIEW_SCREENSHOTS, { recursive: true });
      await page.locator(".workspace-tab-bar").first().screenshot({
        path: path.join(process.env.REVIEW_SCREENSHOTS, "tab-inline-rename.png"),
      });
    }
    await chatRename.fill("Release plan v2");
    const renameResponse = page.waitForResponse((r) => r.url().endsWith("/api/thread/rename"));
    await chatRename.press("Enter");
    assert.equal((await renameResponse).status(), 200);
    await page.getByRole("tab", { name: "Release plan v2", exact: true }).waitFor();
    await page.reload();
    await page.getByRole("tab", { name: "Release plan v2", exact: true }).waitFor();
    await page.getByRole("tab", { name: "Release plan v2", exact: true }).dblclick();
    const revertRename = page.getByRole("textbox", { name: "Rename tab Release plan v2" });
    await revertRename.fill("Plan release");
    const revertResponse = page.waitForResponse((r) => r.url().endsWith("/api/thread/rename"));
    await revertRename.press("Enter");
    assert.equal((await revertResponse).status(), 200);
    await page.getByRole("tab", { name: "Plan release", exact: true }).waitFor();
    await page.goto(url(second));
    await page.getByRole("tab", { name: "Review changes" }).waitFor();
    const panes = page.locator("[data-tab-pane]");
    const bar = panes.first().locator(".workspace-tab-bar");
    const resizePane = async (width) => {
      await panes.first().evaluate((el, width) => {
        el.style.width = width ? width + "px" : "";
      }, width);
      await page.waitForFunction((compact) =>
        document.querySelector(".workspace-tab-bar")?.hasAttribute("data-narrow") === compact, Boolean(width));
    };
    for (const width of [155, 205, 260]) {
      await resizePane(width);
      await bar.getByRole("tab", { name: "Review changes" }).waitFor();
      assert.equal(await bar.getByRole("tab").count(), 1);
      assert.equal(await bar.locator(".tab-scroll-button").count(), 0);
      assert.ok(await bar.evaluate((el) => {
        const strip = el.querySelector(".workspace-tab-strip");
        const tab = strip.querySelector('[data-active="true"]');
        return el.scrollWidth <= el.clientWidth && strip.scrollWidth <= strip.clientWidth + 1 &&
          tab.offsetWidth > 60 && tab.offsetWidth <= strip.clientWidth + 1 && tab.offsetHeight === 30;
      }));
      await bar.getByRole("button", { name: "Pane actions" }).click();
      if (width === 155) await page.getByRole("menuitem", { name: "Home", exact: true }).waitFor();
      await page.getByRole("menuitem", { name: "Split right", exact: true }).waitFor();
      await page.getByRole("menuitem", { name: "Plan release", exact: true }).click();
      await bar.getByRole("tab", { name: "Plan release", selected: true }).waitFor();
      await bar.getByRole("button", { name: "Pane actions" }).click();
      await page.getByRole("menuitem", { name: "Review changes", exact: true }).click();
      assert.equal(await bar.locator(".shell-history button:visible").count(), 2);
    }
    await resizePane(0);
    await bar.locator(".workspace-tab").nth(1).waitFor();
    assert.equal(await bar.getByRole("tab").count(), 2);
    assert.ok(await bar.locator(".workspace-tab").evaluateAll(items => items.every(tab =>
      tab.offsetWidth >= 104 && tab.offsetWidth <= 210 && tab.offsetHeight === 30)));
    assert.equal((await bar.boundingBox()).height, 44);
    assert.equal(await bar.evaluate(el => getComputedStyle(el).borderBottomWidth), "0px");
    assert.equal(await page.locator(".shell-history").count(), 1);
    assert.equal(await page.locator(".workspace-tab-bar[data-lead] .shell-history").count(), 1);
    const sheetStyle = await panes.first().evaluate(el => {
      const style = getComputedStyle(el);
      return [style.borderRadius, style.overflow, style.boxShadow !== "none"];
    });
    assert.deepEqual(sheetStyle, ["12px", "hidden", true]);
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
    const menuSearch = page.getByPlaceholder("Search files, agents…");
    const logo = page.getByRole("menuitem").filter({ hasText: "Antigravity" }).getByRole("img", { name: "Antigravity" });
    for (const query of ["", "anti"]) {
      await menuSearch.fill(query);
      await logo.waitFor();
      assert.ok(await logo.evaluate(async (img) => { await img.decode(); return img.naturalWidth; }));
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
      await page.getByRole("group", { name: "New tab actions" }).getByRole("menuitem", { name: label, exact: true }).click();
    };
    await open("New Terminal");
    const terminal = page.locator('.workspace-tab[data-kind="terminal"] [role="tab"]');
    await page.locator(".xterm-screen").waitFor();
    const runningShell = async () => (await post("pty/list", { workspaceId: w.id }))[0]?.pid;
    const pid = await runningShell();
    assert.ok(pid > 0);
    const pressTab = async (tab) => {
      const source = await tab.boundingBox();
      await page.mouse.move(source.x + 12, source.y + 12);
      await page.mouse.down();
      return source;
    };
    const beginDrag = async (tab) => {
      const source = await pressTab(tab);
      await page.mouse.move(source.x + 24, source.y + 12, { steps: 3 });
    };
    const hoverDrop = async (pane, zone, x, y, steps = 10) => {
      const body = await pane.locator(".workspace-pane-body").boundingBox();
      const gutter = 8;
      const splitWidth = (body.width - gutter) / 2;
      const splitHeight = (body.height - gutter) / 2;
      await page.mouse.move(body.x + body.width * x, body.y + body.height * y, { steps });
      const overlay = pane.locator(`.workspace-drop.${zone}[data-over=true] .workspace-drop-overlay`);
      await overlay.waitFor({ timeout: 1000 });
      assert.equal(await page.locator(".workspace-drop[data-over=true]").count(), 1);
      const preview = page.locator(".workspace-tab-preview");
      assert.ok((await preview.locator(".tab-name").innerText()).trim());
      const horizontal = zone === "left" || zone === "right";
      const vertical = zone === "up" || zone === "down";
      await page.waitForFunction(({ pointer, target }) => {
        const ghost = document.querySelector(".workspace-tab-preview")?.getBoundingClientRect();
        const bounds = document.querySelector(".workspace-drop[data-over=true] .workspace-drop-overlay")?.getBoundingClientRect();
        return ghost && bounds &&
          Math.abs(ghost.left + 12 - pointer.x) <= 2 && Math.abs(ghost.top + 12 - pointer.y) <= 2 &&
          Math.abs(bounds.left - target.x) <= 1 && Math.abs(bounds.top - target.y) <= 1 &&
          Math.abs(bounds.width - target.width) <= 1 && Math.abs(bounds.height - target.height) <= 1;
      }, {
        pointer: { x: body.x + body.width * x, y: body.y + body.height * y },
        target: {
          x: body.x + (zone === "right" ? splitWidth + gutter : 0),
          y: body.y + (zone === "down" ? splitHeight + gutter : 0),
          width: horizontal ? splitWidth : body.width,
          height: vertical ? splitHeight : body.height,
        },
      }, { timeout: 1000 });
    };
    const dragTo = async (tab, pane, zone, x, y) => {
      await beginDrag(tab);
      await hoverDrop(pane, zone, x, y);
    };
    const plan = page.getByRole("tab", { name: "Plan release" });
    const planPane = panes.filter({ has: plan });
    const sourceBody = await planPane.locator(".workspace-pane-body").boundingBox();
    const pressedTab = await pressTab(terminal);
    const straightDownX = (pressedTab.x + 12 - sourceBody.x) / sourceBody.width;
    await hoverDrop(planPane, "up", straightDownX, 0.1, 1);
    for (const [zone, x, y] of [["left", 0.1, 0.45], ["down", 0.5, 0.9], ["right", 0.9, 0.5]]) {
      await hoverDrop(planPane, zone, x, y);
      assert.equal(await panes.count(), 1);
    }
    await page.mouse.move(sourceBody.x + sourceBody.width / 2, sourceBody.y + sourceBody.height / 2);
    await page.locator(".workspace-drop[data-over=true]").waitFor({ state: "hidden" });
    await hoverDrop(planPane, "right", 0.9, 0.5);
    await page.mouse.move(sourceBody.x - 12, sourceBody.y + sourceBody.height / 2);
    await page.locator(".workspace-drop[data-over=true]").waitFor({ state: "hidden" });
    await page.mouse.up();
    await page.locator(".workspace-tab-preview").waitFor({ state: "hidden" });
    assert.equal(await panes.count(), 1);
    await page.evaluate(() => {
      window.addEventListener("pointerdown", (event) => {
        document.querySelector("[data-workspace-layout]").dataset.testPointerId = event.pointerId;
      }, { capture: true, once: true });
    });
    await dragTo(terminal, planPane, "left", 0.1, 0.5);
    await planPane.locator(".workspace-pane-body").evaluate((body) => {
      const workspace = body.closest("[data-workspace-layout]");
      const rect = body.getBoundingClientRect();
      workspace.dispatchEvent(new PointerEvent("pointerup", {
        bubbles: true,
        pointerId: Number(workspace.dataset.testPointerId),
        pointerType: "mouse",
        isPrimary: true,
        clientX: rect.left + rect.width * 0.9,
        clientY: rect.top + rect.height * 0.5,
      }));
    });
    await page.mouse.up();
    await panes.nth(1).waitFor();
    assert.equal(await panes.last().locator(terminal).count(), 1);
    await dragTo(terminal, planPane, "center", 0.5, 0.5);
    await page.mouse.up();
    await panes.nth(1).waitFor({ state: "detached" });
    for (const [zone, x, y] of [["left", 0.1, 0.5], ["up", 0.5, 0.1]]) {
      await dragTo(terminal, planPane, zone, x, y);
      await page.mouse.up();
      await panes.nth(1).waitFor();
      const moved = await panes.filter({ has: terminal }).boundingBox();
      const original = await planPane.boundingBox();
      assert.ok(zone === "left" ? moved.x + moved.width <= original.x : moved.y + moved.height <= original.y);
      if (zone === "up") {
        const handle = page.getByRole("separator", { name: "Resize split" });
        const rect = await handle.boundingBox();
        const cx = rect.x + rect.width / 2, cy = rect.y + rect.height / 2;
        assert.equal(rect.height, 8);
        await page.mouse.move(cx, cy);
        await page.mouse.down();
        await page.mouse.move(cx, cy + 74, { steps: 6 });
        await page.mouse.up();
        const after = await panes.filter({ has: terminal }).boundingBox();
        assert.ok(Math.abs(after.height - moved.height - 74) <= 1);
        assert.equal(await handle.getAttribute("data-resizing"), null);
      }
      await dragTo(terminal, planPane, "center", 0.5, 0.5);
      await page.mouse.up();
      await panes.nth(1).waitFor({ state: "detached" });
    }
    const dragTerminal = () => dragTo(terminal, planPane, "right", 0.92, 0.4);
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
    const band = await divider.evaluate(el => {
      const style = getComputedStyle(el, "::before");
      return { width: style.width, height: style.height, visible: Number(style.opacity) > 0 };
    });
    assert.deepEqual(band, { width: "2px", height: "36px", visible: true });
    await divider.dblclick();
    assert.equal(await divider.getAttribute("aria-valuenow"), "50");
    const dividerBounds = await divider.boundingBox();
    await page.mouse.move(dividerBounds.x + dividerBounds.width / 2, dividerBounds.y + dividerBounds.height / 2);
    await page.mouse.down();
    await page.mouse.move(dividerBounds.x + dividerBounds.width / 2 + 40, dividerBounds.y + dividerBounds.height / 2, { steps: 4 });
    await page.waitForFunction(() => {
      const handle = document.querySelector(".workspace-divider[data-resizing]");
      return handle && handle.getAttribute("aria-valuenow") !== "50" && getComputedStyle(handle, "::before").height === "72px";
    });
    await page.keyboard.press("Escape");
    await page.mouse.up();
    assert.equal(await divider.getAttribute("aria-valuenow"), "50");
    assert.equal(await divider.getAttribute("data-resizing"), null);
    await shot("right");
    await open("Working changes");
    const diff = page.getByRole("tab", { name: "Working changes" });
    const terminalPane = panes.filter({ has: terminal });
    await dragTo(diff, terminalPane, "left", 0.0075, 0.55);
    await hoverDrop(terminalPane, "down", 0.5, 0.9);
    await page.mouse.up();
    await panes.nth(2).waitFor();
    await diff.click();
    assert.equal(await runningShell(), pid);
    const headers = await panes.locator(".workspace-tab-bar").evaluateAll(items => items.map(el => {
      const box = el.getBoundingClientRect();
      return [box.y, box.height, !!el.querySelector(".shell-history")];
    }));
    assert.deepEqual(headers, [[8, 44, true], [8, 44, false], [442, 44, false]]);
    const rows = await terminalPane.boundingBox();
    const lower = await panes.filter({ has: diff }).boundingBox();
    assert.equal(lower.y - rows.y - rows.height, 8);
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
    await page.getByRole("group", { name: "New tab actions" }).getByRole("menuitem", { name: "Open file…", exact: true }).click();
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
    await renamed.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Split right", exact: true }).click();
    await panes.nth(1).waitFor();
    const previousGroup = await renamed.evaluate(el => el.closest("[data-tab-pane]").dataset.tabPane);
    await renamed.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Move to…" }).hover();
    await page.getByRole("menuitem", { name: /^Pane [0-9]+$/ }).first().click();
    assert.notEqual(await renamed.evaluate(el => el.closest("[data-tab-pane]").dataset.tabPane), previousGroup);
    await renamed.click();
    const documentText = page.locator(".file-editor:visible .rich-prose");
    await documentText.getByText("Notebook").click();
    await page.keyboard.press("Meta+ArrowDown");
    await page.keyboard.type(" draft");
    const dirty = renamed.locator("..").getByLabel("Unsaved changes");
    await dirty.waitFor();
    const draftText = await documentText.innerText();
    assert.match(draftText, /Notebook\s+draft/);
    await panes.filter({ has: renamed }).getByRole("button", { name: "Pane actions" }).click();
    await page.getByRole("menuitem", { name: "Split right", exact: true }).click();
    const destination = panes.filter({ has: page.locator(".workspace-landing") });
    await destination.waitFor();
    const targetGroup = await destination.getAttribute("data-tab-pane");
    await dragTo(renamed, destination, "center", 0.5, 0.5);
    await page.mouse.up();
    await dirty.waitFor();
    assert.equal(await renamed.evaluate(el => el.closest("[data-tab-pane]").dataset.tabPane), targetGroup);
    assert.equal(await documentText.innerText(), draftText);
    assert.equal(await fs.readFile(path.join(repo, "README.md"), "utf8"), "# Notebook\n");
    await page.locator(".file-editor:visible").getByRole("button", { name: "Save", exact: true }).click();
    await dirty.waitFor({ state: "detached" });
    assert.match(await fs.readFile(path.join(repo, "README.md"), "utf8"), /^# Notebook\s+draft\s*$/);
    const anotherRepo = path.join(preview.dir, "another");
    execFileSync("git", ["init", "-q", anotherRepo]);
    await fs.writeFile(path.join(anotherRepo, "hello.md"), "# Hello\n");
    const another = await post("project/add", { path: anotherRepo });
    const [other] = await post("workspaces/list", { projectId: another.id });
    await page.goto(preview.url + "/#screen=workspaces&ws=" + other.id);
    const emptyWorkspace = page.locator('[data-workspace-layout="' + other.id + '"]');
    const welcome = page.locator("[data-welcome-workspace]");
    const workspacePath = page.locator(".ws-project[data-current]");
    const search = emptyWorkspace.getByPlaceholder("Search agents and files");
    await search.waitFor();
    assert.equal(await welcome.count(), 0);
    assert.equal(await page.getByRole("tab").count(), 0);
    await workspacePath.filter({ hasText: "another" }).waitFor();
    await search.fill("missing");
    await search.press("Escape");
    assert.equal(await search.inputValue(), "");
    assert.equal(await search.evaluate(el => el === document.activeElement), true);
    await search.fill("hello");
    await page.getByRole("option", { name: "hello.md" }).waitFor();
    await search.press("Enter");
    const hello = page.getByRole("tab", { name: "hello.md", selected: true });
    await hello.waitFor();
    await emptyWorkspace.getByRole("button", { name: "Close hello.md", exact: true }).click();
    await welcome.waitFor();
    await page.waitForURL(/#\/welcome$/);
    await welcome.locator(".home-context").waitFor();
    assert.equal(await welcome.getAttribute("data-welcome-workspace"), other.id);
    assert.equal(await page.locator("[data-workspace-layout], .workspace-path, .ws-project[data-current]").count(), 0);
    await page.keyboard.press("Escape");
    await welcome.waitFor();
    await page.keyboard.press("Meta+Shift+t");
    await hello.waitFor();
    await workspacePath.filter({ hasText: "another" }).waitFor();
    await emptyWorkspace.getByRole("button", { name: "Pane actions" }).click();
    await page.getByRole("menuitem", { name: "Split right", exact: true }).click();
    await search.waitFor();
    await emptyWorkspace.getByRole("button", { name: "Close hello.md", exact: true }).click();
    await search.waitFor();
    assert.equal(await welcome.count(), 0);
    await workspacePath.filter({ hasText: "another" }).waitFor();
    await page.keyboard.press("Meta+Shift+t");
    await hello.waitFor();
    await page.keyboard.press("Meta+w");
    await welcome.waitFor();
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
    const savedChat = await chat("Keep this chat");
    await page.goto(url(savedChat));
    const savedTab = page.getByRole("tab", { name: "Keep this chat", selected: true });
    await savedTab.waitFor();
    const savedPane = panes.filter({ has: savedTab });
    const editor = savedPane.locator("[data-native-chat-prompt-editor]:not([data-parked] *, .chat-layer[inert] *):visible");
    await editor.fill("keep this draft");
    const moved = path.join(preview.dir, "renamed notebook");
    const focus = () => page.evaluate(() => window.dispatchEvent(new Event("focus")));
    const locate = savedPane.getByRole("button", { name: "Locate folder", exact: true });
    await fs.rename(repo, moved);
    await focus();
    await locate.waitFor();
    assert.equal(await editor.getAttribute("contenteditable"), "false");
    await fs.rename(moved, repo);
    await focus();
    await locate.waitFor({ state: "hidden" });
    assert.equal(await editor.getAttribute("contenteditable"), "true");
    await fs.rename(repo, moved);
    await focus();
    await locate.click();
    const dialog = page.getByRole("dialog", { name: "Locate project folder" });
    await dialog.getByRole("textbox").fill(moved);
    await dialog.getByRole("button", { name: "Locate folder" }).click();
    await locate.waitFor({ state: "hidden" });
    await editor.filter({ hasText: "keep this draft" }).waitFor();
    await page.reload();
    await savedTab.waitFor();
    await editor.filter({ hasText: "keep this draft" }).waitFor();
    assert.equal(await editor.innerText(), "keep this draft");
    for (const id of [first, second, savedChat]) {
      const { thread } = await post("chat/read", { id });
      assert.equal(thread.repo, await fs.realpath(moved));
      assert.equal(thread.workspaceId, w.id);
    }
    assert.deepEqual(errors, []);
    console.log(
      "Tabs, nested drag split, SQLite restart, focus restore and folder relocation passed",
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
