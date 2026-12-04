const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke() {
  const preview = await startTempPreview("hunklo-sidebar-");
  let browser;
  try {
    browser = await (process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium).launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(7000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    async function post(route, data = {}) {
      const response = await page.request.post(preview.url + "/api/" + route, { data });
      assert.ok(response.ok(), await response.text());
      return response.json();
    }
    await post("settings/set", { patch: { onboarding: { done: true } } });
    const projects = [];
    for (const name of ["Atlas", "Notebook", "Workbench"]) {
      const repo = path.join(preview.dir, name);
      execFileSync("git", ["init", "-q", "-b", "main", repo]);
      execFileSync("git", ["-C", repo, "-c", "user.name=Sidebar", "-c", "user.email=sidebar@example.org", "commit", "-q", "--allow-empty", "-m", "Initial"]);
      projects.push(await post("project/add", { path: repo }));
    }
    const [atlas, notebook] = projects;
    const bin = path.join(preview.dir, "fakeagent");
    execFileSync(process.env.GO_BIN || "/usr/local/go/bin/go", ["build", "-o", bin, "./cmd/fakeagent"], {
      cwd: "apps/desktop",
    });
    await post("agent/configure", {
      agent: {
        providers: [{ id: "fake", name: "Fake agent", kind: "fake", model: "fake-pro", binary: bin }],
      },
    });
    const stamp = new Date().toISOString();
    function sql(statement) {
      execFileSync("sqlite3", [path.join(preview.state, "hunklo.db")], { input: statement });
    }
    function row(project, id, name, patch = {}) {
      return {
        isArchived: false,
        isSleeping: false,
        isMain: false,
        isUnread: false,
        isPinned: false,
        isMuted: false,
        sortOrder: 0,
        added: 0,
        deleted: 0,
        comment: "",
        id,
        displayName: name,
        kind: "folder",
        projectId: project.id,
        path: path.join(preview.dir, id),
        branch: "hunklo/" + id,
        lastActivityAt: stamp,
        createdAt: stamp,
        ...patch,
      };
    }
    async function insert(rows) {
      await Promise.all(rows.map((w) => fs.mkdir(w.path, { recursive: true })));
      sql(
        "BEGIN;" +
          rows
            .map(
              (w) =>
                "INSERT INTO workspaces(id,data) VALUES ('" +
                w.id +
                "','" +
                JSON.stringify(w).replaceAll("'", "''") +
                "');",
            )
            .join("") +
          "COMMIT;",
      );
    }
    await insert([
      row(atlas, "palette", "Jump palette", {
        isPinned: true,
        added: 214,
        deleted: 38,
        comment: "Keyboard navigation and quick open",
      }),
      row(atlas, "layout", "Split panes", { isUnread: true, added: 42, deleted: 9, manualOrder: 1 }),
      row(atlas, "retry", "Retry failed turns", { manualOrder: 2 }),
      row(atlas, "child", "Retry scheduler", { parentId: "retry" }),
      row(notebook, "search", "Session search", {
        linkedItems: [{ type: "issue", provider: "Linear", identifier: "ENG-214", number: 214 }],
      }),
    ]);
    const openChats = {};
    const openChat = (ws, t) => (openChats[ws] ??= []).push(t);
    for (const [ws, title, status] of [
      ["palette", "Implement jump palette", "running"],
      ["palette", "Review keyboard flow", "waiting_approval"],
      ["layout", "Persist panel layout", "completed"],
      ["child", "Investigate timeout", "failed"],
    ]) {
      const t = await post("chat/create", { workspaceId: ws, title, provider: "fake", model: "fake-pro" });
      sql("UPDATE threads SET status='" + status + "' WHERE id='" + t.id + "';");
      openChat(ws, t);
    }
    for (const title of ["Archive this chat", "Delete this chat"]) {
      openChat("retry", await post("chat/create", { workspaceId: "retry", title, provider: "fake", model: "fake-pro" }));
    }
    for (const [ws, chats] of Object.entries(openChats)) {
      const tabs = chats.map((t, sortOrder) => ({
        id: "chat:" + t.id,
        contentType: "agent-session",
        entityId: t.id,
        worktreeId: ws,
        groupId: "main",
        createdAt: Date.now(),
        label: t.title,
        sortOrder,
      }));
      await post("workspace/layout/set", {
        workspaceId: ws,
        layout: {
          tabs,
          root: { type: "leaf", groupId: "main" },
          groups: [{ id: "main", worktreeId: ws, activeTabId: tabs[0].id, tabOrder: tabs.map((tab) => tab.id) }],
          activeGroupId: "main",
        },
      });
    }
    const primary = (await post("workspaces/list", {projectId:atlas.id})).find(w=>w.isMain);
    await page.goto(preview.url + "/#screen=workspaces&ws=" + primary.id);
    const side = page.getByRole("complementary", { name: "Workspace sidebar" });
    const card = (id) => side.locator('[data-card="' + id + '"]');
    await card("retry").waitFor();
    const nameLeft = id => card(id).locator(".ws-title > .truncate").evaluate(el => el.getBoundingClientRect().left);
    assert.equal(await nameLeft(primary.id), await nameLeft("retry"));
    await card("retry").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Sleep", exact: true }).hover();
    const subtree = page.getByRole("menuitem", { name: "With Descendants (1)" });
    const labelOffset = item => item.evaluate(el => {
      const range = document.createRange();
      range.selectNodeContents(el.lastChild);
      return range.getBoundingClientRect().left - el.getBoundingClientRect().left;
    });
    await subtree.waitFor();
    assert.equal(await labelOffset(subtree), await labelOffset(page.getByRole("menuitem", { name: "This Workspace" })));
    await subtree.click();
    const sleeping = side.getByRole("button", { name: "Sleeping · 2" });
    await sleeping.waitFor();
    assert.equal(await sleeping.getAttribute("aria-expanded"), "false");
    assert.equal(await sleeping.locator("svg").count(), 1);
    await sleeping.click();
    await card("retry").getByRole("button", { name: "Hide child workspaces" }).click();
    await card("child").waitFor({ state: "hidden" });
    await card("retry").getByRole("button", { name: "Show child workspaces" }).click();
    await card("child").waitFor();
    await sleeping.click();
    await post("workspace/wake", { ids: ["retry", "child"] });
    await sleeping.waitFor({ state: "hidden" });
    await side.getByRole("button",{name:"Filter workspace visibility"}).click();
    await page.getByRole("menuitem",{name:"Projects",exact:true}).hover();
    await page.getByRole("menuitemcheckbox",{name:"Notebook",exact:true}).click();
    await side.locator(".ws-project").filter({hasText:"Notebook"}).waitFor({state:"hidden"});
    await page.keyboard.press("Escape");
    await side.getByRole("button",{name:"Filter workspace visibility"}).click();
    await page.getByRole("menuitem",{name:"Clear",exact:true}).click();
    const projectRow = side.locator(".ws-project").filter({ hasText: "Notebook" });
    const projectAction = (name) => side.getByRole("button", { name: "Actions for " + name });
    await projectAction("Notebook").click();
    await page.getByRole("menuitem", { name: "New group from project…" }).click();
    const groupDialog = page.getByRole("dialog", { name: "New project group" });
    await groupDialog.getByLabel("Group name").fill("Product");
    const createGroup = page.waitForResponse(response => response.url().endsWith("/api/project/update"));
    await groupDialog.getByRole("button", { name: "Create group" }).click();
    const grouped = await (await createGroup).json();
    assert.ok(grouped.projectGroupId);
    assert.equal(grouped.projectGroupName, "Product");
    await side.getByRole("button", { name: /^Product · 1$/ }).waitFor();
    await projectAction("Workbench").click();
    await page.getByRole("menuitem", { name: "Move to group" }).hover();
    const move = page.waitForResponse(response => response.url().endsWith("/api/project/update"));
    await page.getByRole("menuitem", { name: "Product", exact: true }).click();
    assert.equal((await (await move).json()).projectGroupId, grouped.projectGroupId);
    await projectAction("Workbench").click();
    const leave = page.waitForResponse(response => response.url().endsWith("/api/project/update"));
    await page.getByRole("menuitem", { name: "Remove from group" }).click();
    assert.ok(!(await (await leave).json()).projectGroupId);
    await projectAction("Notebook").click();
    await page.getByRole("menuitem", { name: "Change project icon" }).click();
    await page.waitForURL(/target=project-icon/);
    await page.getByRole("button", { name: "Back to app" }).click();
    await projectRow.hover();
    await projectRow.getByLabel("Create workspace for project").click();
    const createDialog = page.getByRole("dialog");
    await createDialog.waitFor();
    assert.match(await createDialog.getByRole("button", { name: "Project", exact: true }).innerText(), /Notebook/);
    await page.keyboard.press("Escape");
    await createDialog.waitFor({ state: "hidden" });
    await card(primary.id).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Parent & Children" }).hover();
    await page.getByRole("menuitem", { name: "Create child workspace" }).click();
    await createDialog.getByRole("button", { name: "Advanced" }).click();
    assert.equal(await createDialog.getByLabel("Parent workspace").innerText(), primary.displayName);
    await createDialog.getByLabel("Workspace source").fill("Sidebar child");
    const created = page.waitForResponse(response => response.url().endsWith("/api/workspace/create"));
    await createDialog.getByRole("button", { name: /^Create / }).click();
    const result = await created;
    assert.ok(result.ok(), await result.text());
    assert.equal((await result.json()).parentId, primary.id);
    await createDialog.waitFor({ state: "hidden" });
    const chat = title => side.locator(".ws-chat").filter({ hasText: title });
    await chat("Archive this chat").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Rename chat" }).click();
    await page.getByLabel("Chat name").fill("Renamed session");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await chat("Renamed session").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Archive chat" }).click();
    await chat("Renamed session").waitFor({ state: "hidden" });
    await chat("Delete this chat").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Delete chat…" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete chat" }).click();
    await chat("Delete this chat").waitFor({ state: "hidden" });
    for (const label of ["Working", "Needs attention", "Done", "Failed"])
      await side.getByRole("img", { name: label, exact: true }).first().waitFor();
    await card("retry").getByRole("button", { name: "Hide child workspaces" }).click();
    await card("child").waitFor({ state: "hidden" });
    await card("retry").getByRole("button", { name: "Show child workspaces" }).click();
    await card("child").waitFor();
    await card("layout").locator(".ws-title span.unread").dblclick();
    const rename = side.getByLabel("Workspace name");
    await rename.fill("Pane layout");
    await rename.press("Enter");
    await card("layout").getByText("Pane layout").waitFor();
    await card("layout").locator(".ws-meta").dblclick();
    const details = page.getByRole("dialog", { name: "Edit Workspace Details" });
    await details.getByLabel("Comment").fill("Persisted per workspace");
    await details.getByRole("button", { name: "Save", exact: true }).click();
    await card("layout").getByText("Persisted per workspace").waitFor();
    await card("layout").click({ modifiers: ["Meta"] });
    await card("retry").click({ modifiers: ["Shift"] });
    await card("retry").click({ button: "right" });
    await page.getByText("2 workspaces", { exact: true }).waitFor();
    await page.getByRole("menuitem", { name: "Sleep", exact: true }).click();
    await side.getByRole("button", { name: "Sleeping · 2" }).click();
    await card("retry").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Wake", exact: true }).click();
    await side.locator('[data-row="sleeping"]').waitFor({ state: "hidden" });
    await card("layout").scrollIntoViewIfNeeded();
    await card("retry").scrollIntoViewIfNeeded();
    const source = await card("layout").boundingBox(),
      dest = await card("retry").boundingBox();
    await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
    await page.mouse.down();
    await page.mouse.move(dest.x + dest.width / 2, dest.y + dest.height / 2, { steps: 18 });
    await page.mouse.up();
    await page.waitForFunction(
      () =>
        document
          .querySelector('[data-card="retry"]')
          .compareDocumentPosition(document.querySelector('[data-card="layout"]')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    );
    await page.reload();
    await card("layout").waitFor();
    assert.ok(
      await card("retry").evaluate(
        (el) =>
          el.compareDocumentPosition(document.querySelector('[data-card="layout"]')) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    );
    const shots = process.env.REVIEW_SCREENSHOTS;
    if (shots) {
      await fs.mkdir(shots, { recursive: true });
      for (const [width, height] of [
        [1440, 900],
        [1180, 800],
      ]) {
        await page.setViewportSize({ width, height });
        for (const theme of ["dark", "light"]) {
          await post("settings/set", { patch: { themeMode: theme } });
          await page.reload();
          await card("layout").waitFor();
          await page.waitForFunction(
            (dark) => document.documentElement.classList.contains("dark") === dark,
            theme === "dark",
          );
          await page.screenshot({
            path: path.join(shots, theme + "-" + width + "x" + height + ".png"),
            animations: "disabled",
          });
        }
      }
    }
    await card("retry").focus();
    await page.keyboard.press("F2");
    await side.getByLabel("Workspace name").fill("Unsaved");
    await page.keyboard.press("Escape");
    assert.equal(await card("retry").getAttribute("aria-label"), "Retry failed turns");
    await card("layout").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Edit Details…", exact: true }).click();
    await details.getByLabel("Name", { exact: true }).fill(":rocket: Layout");
    await details.getByRole("button", { name: "Save" }).click();
    await card("layout").getByText("🚀 Layout", { exact: true }).waitFor();
    await card("layout").click();
    await page.keyboard.press("Meta+j");
    const jump = page.getByRole("dialog", { name: "Jump to..." });
    await jump.getByRole("combobox").waitFor();
    await page.keyboard.press("Escape");
    await jump.waitFor({ state: "hidden" });
    await side.getByRole("button", { name: "Filter workspace visibility" }).click();
    const filter = page.getByRole("menu").getByLabel("Filter workspaces", { exact: true });
    await filter.fill("notebook");
    await page.keyboard.press("Escape");
    await card("layout").waitFor({ state: "hidden" });
    await side.getByRole("button", { name: "Reveal current workspace" }).click();
    await card("layout").waitFor();
    const existing = (await post("workspaces/list")).length;
    await insert(
      Array.from({ length: 300 - existing }, (_, i) =>
        row(projects[2], "bench-" + i, "Workspace " + i, { manualOrder: i }),
      ),
    );
    await page.reload();
    await side.locator("[data-index]").first().waitFor();
    const counts = [];
    for (const fraction of [0, 0.16, 0.33, 0.5, 0.75, 1, 0]) {
      await side.locator(".ws-scroll").evaluate((el, f) => {
        el.scrollTop = f * (el.scrollHeight - el.clientHeight);
      }, fraction);
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      );
      counts.push(await side.locator("[data-index]").count());
      assert.ok(
        await side.locator(".ws-scroll").evaluate((el) => {
          const r = el.getBoundingClientRect();
          return [0.25, 0.5, 0.75].every((f) =>
            document.elementFromPoint(r.x + r.width / 2, r.y + r.height * f)?.closest("[data-row]"),
          );
        }),
      );
    }
    assert.ok(Math.max(...counts) < 65);
    const timing = await side.locator(".ws-scroll").evaluate(async (el) => {
      const deltas = [];
      const next = () => new Promise((resolve) => requestAnimationFrame(resolve));
      let before = await next();
      for (let frame = 0; frame < 90; frame++) {
        el.scrollTop += 35;
        const now = await next();
        deltas.push(now - before);
        before = now;
      }
      deltas.sort((a, b) => a - b);
      return { median: deltas[45], p95: deltas[85] };
    });
    console.log("Frame intervals in ms", timing);
    assert.deepEqual(errors, []);
    console.log("300 workspaces; mounted rows:", counts.join(", "));
  } finally {
    await browser?.close();
    await preview.close();
  }
}
smoke().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
