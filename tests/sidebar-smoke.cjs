const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function revealCurrent(page) {
  await page.getByRole("button", { name: "Filter workspace visibility", exact: true }).click();
  await page.getByRole("menuitem", { name: "Show current session", exact: true }).click();
}

async function smoke() {
  const launcher = await fs.mkdtemp(path.join(os.tmpdir(), "soviff-sidebar-launcher-"));
  const launchLog = path.join(launcher, "launch.log");
  let preview;
  let browser;
  try {
    await fs.writeFile(path.join(launcher, "open"),
      '#!/bin/sh\nprintf "%s\\n" "$@" >> "$SOVIFF_LAUNCH_LOG"\n', { mode: 0o700 });
    preview = await startTempPreview("soviff-sidebar-", {
      ...process.env,
      PATH: launcher + path.delimiter + process.env.PATH,
      SOVIFF_LAUNCH_LOG: launchLog,
    });
    const isWebKit = process.env.REVIEW_BROWSER === "webkit";
    browser = await (isWebKit ? webkit : chromium).launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    if (isWebKit) {
      await page.addInitScript(() => {
        const writeText = navigator.clipboard.writeText.bind(navigator.clipboard);
        Object.defineProperty(navigator.clipboard, "writeText", {
          value: async (value) => {
            await writeText(value);
            window.sidebarClipboard = value;
          },
        });
      });
    } else {
      await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: preview.url });
    }
    page.setDefaultTimeout(7000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    async function post(route, data = {}) {
      const response = await page.request.post(preview.url + "/api/" + route, { data });
      assert.ok(response.ok(), await response.text());
      return response.json();
    }
    await post("settings/set", { patch: { onboarding: { done: true }, uiLanguage: "en" } });
    const applications = [
      ["finder", "Finder", "com.apple.finder"],
      ["terminal", "Terminal", "com.apple.Terminal"],
      ["goland", "GoLand", "com.jetbrains.goland"],
      ["vscode", "VS Code", "com.microsoft.VSCode"],
      ["zed", "Zed", "dev.zed.Zed"],
      ["cursor", "Cursor", "com.todesktop.230313mzl4w4u92"],
    ];
    await page.route("**/api/system/open-in-targets", route =>
      route.fulfill({ json: applications.map(([id]) => id) }));
    const projects = [];
    for (const name of ["Atlas", "Notebook", "Workbench"]) {
      const repo = path.join(preview.dir, name);
      execFileSync("git", ["init", "-q", "-b", "main", repo]);
      execFileSync("git", ["-C", repo, "-c", "user.name=Sidebar", "-c", "user.email=sidebar@example.org", "commit", "-q", "--allow-empty", "-m", "Initial"]);
      projects.push(await post("project/add", { path: repo }));
    }
    const [atlas, notebook] = projects;
    await post("project/update", { id: atlas.id, patch: { icon: { type: "text", text: "WW" } } });
    const bin = path.join(preview.dir, "fakeagent");
    execFileSync(process.env.GO_BIN || "/usr/local/go/bin/go", ["build", "-o", bin, "./cmd/fakeagent"], {
      cwd: "apps/desktop",
    });
    const scenario = path.join(preview.dir, "status.jsonl");
    await fs.writeFile(scenario, '{"op":"sleep","ms":800}\n{"op":"text_delta","text":"Done"}\n');
    await post("agent/configure", {
      agent: {
        providers: [
          { id: "fake", name: "Fake agent", kind: "fake", model: "fake-pro", binary: bin, scenario },
          { id: "second-fake", name: "Second fake agent", kind: "fake", model: "fake-pro", binary: bin },
        ],
      },
    });
    const stamp = new Date().toISOString();
    function sql(statement) {
      execFileSync("sqlite3", [path.join(preview.state, "soviff.db")], { input: statement });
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
        branch: "soviff/" + id,
        lastActivityAt: stamp,
        createdAt: stamp,
        ...patch,
      };
    }
    async function insert(rows) {
      await Promise.all(rows.map(async (w) => {
        if (w.id.startsWith("bench-")) return fs.mkdir(w.path, { recursive: true });
        const project = projects.find((p) => p.id === w.projectId);
        execFileSync("git", ["-C", project.path, "worktree", "add", "-q", "-b", w.branch, w.path]);
        w.path = await fs.realpath(w.path);
        w.kind = "worktree";
      }));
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
    await side.getByRole("button", { name: "Filter workspace visibility" }).click();
    await page.getByRole("menuitemcheckbox", { name: "Workspace details" }).click();
    const card = (id) => side.locator('[data-card="' + id + '"]');
    const option = (name) => page.getByRole("menuitem", { name, exact: true });
    await card("retry").waitFor();
    await card("palette").waitFor();
    assert.doesNotMatch(await card("palette").innerText(), /\+214|−38/);
    const session = thread => side.locator('[data-sidebar-chat="' + thread.id + '"]');
    for (const [thread, state] of [
      [openChats.palette[0], "working"],
      [openChats.palette[1], "needs"],
      [openChats.layout[0], "done"],
      [openChats.child[0], "failed"],
      [openChats.retry[0], "idle"],
    ]) {
      const badge = session(thread).locator('.ws-chat-trailing [data-agent-state="' + state + '"]');
      await badge.waitFor();
      assert.equal(await badge.evaluate(el => getComputedStyle(el).opacity), "1");
      assert.equal(await session(thread).locator("[data-agent-state], .ws-dot").count(), 1);
    }
    const background = openChats.layout[0];
    const location = page.url();
    await post("thread/send", { id: background.id, repo: background.repo, provider: "fake", prompt: "Check layout" });
    await session(background).locator('[data-agent-state="working"]').waitFor();
    await session(background).locator('.ws-chat-trailing [data-state="unread"]').waitFor();
    assert.equal((await post("thread/get", { id: background.id })).thread.status, "completed");
    assert.equal(page.url(), location);
    await session(background).hover();
    await session(background).locator('.ws-chat-trailing [data-state="unread"]').waitFor();
    await card("palette").hover();
    const previewCard = page.locator(".ws-preview:visible").first();
    await previewCard.locator("dt").filter({ hasText: "Folder" }).waitFor();
    assert.equal(await previewCard.getByText("Changes", { exact: true }).count(), 0);
    await page.mouse.move(0, 0);
    const atlasBadge = side.locator(".ws-project").filter({ hasText: "Atlas" }).getByText("WW", { exact: true });
    await atlasBadge.waitFor();
    await page.evaluate(() => document.fonts.ready);
    const badgePadding = await atlasBadge.evaluate(glyph => {
      const badge = glyph.closest("[aria-hidden='true']") ?? glyph;
      const tile = badge.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(glyph);
      const ink = range.getBoundingClientRect();
      return [ink.left - tile.left, tile.right - ink.right];
    });
    assert.ok(badgePadding.every(padding => padding >= 1), "WW must fit inside the project badge");
    const primarySurface = card(primary.id).locator("..");
    await primarySurface.click({ button: "right", position: { x: 3, y: 3 } });
    await option("Edit Details…").waitFor();
    assert.equal(await option("Project Group").count(), 0);
    assert.equal(await option("Delete Worktree").count(), 0);
    const shots = process.env.REVIEW_SCREENSHOTS;
    if (shots) {
      await fs.mkdir(shots, { recursive: true });
      await page.getByRole("menu").screenshot({ path: path.join(shots, "primary-context-menu.png"), animations: "disabled" });
    }
    await page.keyboard.press("Escape");
    await page.getByRole("menu").waitFor({ state: "hidden" });
    await side.locator(".ws-project-title").filter({ hasText: "Atlas" }).click({ button: "right" });
    const projectMenu = page.getByRole("menu");
    await projectMenu.waitFor();
    assert.ok(await projectMenu.evaluate((el) => el.scrollHeight <= el.clientHeight), "the project menu must not scroll");
    await option("Remove project…").click();
    const removeDialog = page.getByRole("dialog", { name: "Remove Atlas?" });
    await removeDialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await removeDialog.waitFor({ state: "hidden" });
    await card(primary.id).focus();
    await page.keyboard.press("Shift+F10");
    await option("Parent & Children").waitFor();
    await page.mouse.click(900, 600);
    await page.getByRole("menu").waitFor({ state: "hidden" });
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
    await card("retry").locator("..").getByRole("button", { name: "Wake up" }).click();
    await side.getByRole("button", { name: "Sleeping · 1" }).click();
    await post("workspace/wake", { ids: ["child"] });
    await sleeping.waitFor({ state: "hidden" });
    await side.getByRole("button",{name:"Filter workspace visibility"}).click();
    await page.getByRole("menuitem",{name:"Projects",exact:true}).hover();
    await page.getByRole("menuitemcheckbox",{name:"Notebook",exact:true}).click();
    await side.locator(".ws-project").filter({hasText:"Notebook"}).waitFor({state:"hidden"});
    await page.keyboard.press("Escape");
    await side.getByRole("button",{name:"Filter workspace visibility"}).click();
    await page.getByRole("menuitem",{name:"Clear",exact:true}).click();
    await side.getByRole("button", { name: "Filter workspace visibility" }).click();
    await option("Show on workspace cards").hover();
    await page.getByRole("menuitemcheckbox", { name: "Branch", exact: true }).waitFor();
    assert.equal(await page.getByRole("menuitemcheckbox", { name: "Changed lines" }).count(), 0);
    await page.keyboard.press("Escape");
    await side.getByRole("button", { name: "Filter workspace visibility" }).click();
    await option("Group by").hover();
    await page.getByRole("menuitemcheckbox", { name: "Status", exact: true }).click();
    await side.locator('[data-row="status:in-progress"]').waitFor();
    await side.getByRole("button", { name: "Filter workspace visibility" }).click();
    await option("Group by").hover();
    await page.getByRole("menuitemcheckbox", { name: "Project", exact: true }).click();
    const projectRow = side.locator(".ws-project").filter({ hasText: "Notebook" });
    const projectAction = async (name) => {
      await side.locator(".ws-project-title").filter({ hasText: name }).hover();
      await side.getByRole("button", { name: "Actions for " + name }).click();
    };
    await projectAction("Notebook");
    await option("Project Group").hover();
    await option("New group…").click();
    const groupDialog = page.getByRole("dialog", { name: "New project group" });
    await groupDialog.getByLabel("Group name").fill("Product");
    const createGroup = page.waitForResponse(response => response.url().endsWith("/api/project/update"));
    await groupDialog.getByRole("button", { name: "Create group" }).click();
    const grouped = await (await createGroup).json();
    assert.ok(grouped.projectGroupId);
    assert.equal(grouped.projectGroupName, "Product");
    await side.getByRole("button", { name: /^Product · 1$/ }).waitFor();
    await projectAction("Workbench");
    await option("Project Group").hover();
    const move = page.waitForResponse(response => response.url().endsWith("/api/project/update"));
    await page.getByRole("menuitem", { name: "Product", exact: true }).click();
    assert.equal((await (await move).json()).projectGroupId, grouped.projectGroupId);
    const badgeLeft = (name) => side.locator(".ws-project").filter({ hasText: name }).locator(".ws-project-badge").evaluate((el) => el.getBoundingClientRect().left);
    await side.getByRole("button", { name: /^Product · 2$/ }).waitFor();
    assert.equal(await badgeLeft("Workbench"), await badgeLeft("Notebook"));
    assert.ok(await badgeLeft("Notebook") > await badgeLeft("Atlas"), "grouped projects must be indented");
    await projectAction("Workbench");
    const leave = page.waitForResponse(response => response.url().endsWith("/api/project/update"));
    await option("Project Group").hover();
    await option("Remove from group").click();
    assert.ok(!(await (await leave).json()).projectGroupId);
    await projectAction("Notebook");
    await option("Project settings").click();
    await page.getByText("Project icon", { exact: true }).first().waitFor();
    await page.getByRole("button", { name: "Close settings" }).click();
    await projectRow.hover();
    await projectRow.getByLabel("New chat in Notebook").click();
    await option("New worktree…").click();
    const createDialog = page.getByRole("dialog");
    await createDialog.waitFor();
    assert.match(await createDialog.getByRole("button", { name: "Project", exact: true }).innerText(), /Notebook/);
    await page.keyboard.press("Escape");
    await createDialog.waitFor({ state: "hidden" });
    await card("layout").click({ button: "right" });
    await option("Parent & Children").hover();
    await option("Set parent workspace…").click();
    const parentDialog = page.getByRole("dialog", { name: "Set parent workspace" });
    await parentDialog.getByRole("combobox", { name: "Parent workspace" }).click();
    await page.getByRole("option", { name: "Retry failed turns", exact: true }).click();
    await parentDialog.getByRole("button", { name: "Save parent" }).click();
    await parentDialog.waitFor({ state: "hidden" });
    assert.equal((await post("workspaces/list")).find((workspace) => workspace.id === "layout").parentId, "retry");
    const invalidParent = await page.request.post(preview.url + "/api/workspace/set-parent", {
      data: { id: "retry", parentId: "layout" },
    });
    assert.equal(invalidParent.status(), 400);
    await post("workspace/detach-parent", { id: "layout" });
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
    const chat = title => side.locator(".ws-chat").filter({ has: page.getByText(title, { exact: true }) });
    const chatId = await chat("Archive this chat").getAttribute("data-sidebar-chat");
    const emptyChat = side.locator('[data-sidebar-chat="' + chatId + '"]');
    assert.equal((await post("thread/get", { id: chatId })).turns.length, 0);
    async function chatMenu(submenu) {
      await emptyChat.click({ button: "right" });
      if (submenu) await option(submenu).hover();
    }
    const retryWorkspace = async () => (await post("workspaces/list")).find((workspace) => workspace.id === "retry");
    await emptyChat.click();
    await page.locator('[data-native-chat-prompt-editor]:focus').waitFor();
    await emptyChat.focus();
    await page.keyboard.press("Shift+F10");
    await option("Edit Details…").waitFor();
    assert.deepEqual(await page.locator("[data-slot=context-menu-content] [data-slot=context-menu-label]").allTextContents(),
      ["Chat", "Workspace"]);
    await option("Edit Details…").click();
    const chatDetails = page.getByRole("dialog", { name: "Edit Workspace Details" });
    await chatDetails.getByLabel("Comment").fill("Updated from empty chat");
    await chatDetails.getByRole("button", { name: "Save" }).click();
    await card("retry").getByText("Updated from empty chat").waitFor();
    const siblingId = openChats.retry[1].id;
    for (const [label, action, field, value] of [
      ["Mark Unread", "unread", "unread", true],
      ["Mute Notifications", "mute", "notificationsMuted", true],
      ["Mark Read", "read", "unread", false],
      ["Unmute Notifications", "unmute", "notificationsMuted", false],
    ]) {
      await chatMenu();
      const [response] = await Promise.all([
        page.waitForResponse(r => r.url().endsWith("/api/thread/attention")),
        option(label).click(),
      ]);
      assert.ok(response.ok(), await response.text());
      const event = await response.json();
      assert.equal(event.threadId, chatId);
      assert.equal(event.data.action, action);
      const indicator = field === "unread" ? "Unread" : "Notifications muted";
      await emptyChat.getByLabel(indicator, { exact: true }).waitFor({ state: value ? "attached" : "detached" });
      assert.equal(Boolean((await post("thread/get", { id: chatId })).thread[field]), value);
      assert.equal(Boolean((await post("thread/get", { id: siblingId })).thread[field]), false);
      const workspace = await retryWorkspace();
      assert.equal(workspace.isMuted, false);
      assert.equal(workspace.isUnread, false);
    }
    for (const [label, field, value] of [
      ["Mark Unread", "isUnread", true],
      ["Mark Read", "isUnread", false],
      ["Mute Notifications", "isMuted", true],
      ["Unmute Notifications", "isMuted", false],
      ["Pin all workspace chats", "isPinned", true],
      ["Unpin all workspace chats", "isPinned", false],
    ]) {
      if (field === "isPinned") await chatMenu();
      else await card("retry").locator(".ws-title").click({ button: "right" });
      await option(label).waitFor();
      const [patch] = await Promise.all([
        page.waitForResponse(response => response.url().endsWith("/api/workspace/update")),
        option(label).click(),
      ]);
      assert.equal((await patch.json())[field], value);
    }
    await chatMenu("Move to Status");
    await option("In review").click();
    await card("retry").getByLabel("Workspace status: In review").waitFor();
    assert.equal((await retryWorkspace()).workspaceStatus, "in-review");
    await chatMenu("Sleep");
    await option("This Workspace").click();
    await side.getByRole("button", { name: "Sleeping · 1" }).click();
    assert.equal((await retryWorkspace()).isSleeping, true);
    await chatMenu();
    await option("Wake").click();
    await side.locator('[data-row="sleeping"]').waitFor({ state: "hidden" });
    for (const [label, expected] of [
      ["Folder path", await fs.realpath(path.join(preview.dir, "retry"))],
      ["Workspace name", "Retry failed turns"],
      ["Branch", "soviff/retry"],
    ]) {
      await chatMenu("Copy");
      await option(label).click();
      assert.equal(await page.evaluate((webkit) =>
        webkit ? window.sidebarClipboard : navigator.clipboard.readText(), isWebKit), expected);
    }
    for (const [, label, bundle] of applications) {
      await chatMenu("Open in");
      const opened = page.waitForResponse(response => response.url().endsWith("/api/system/open-in"));
      await option(label).click();
      const response = await opened;
      assert.ok(response.ok(), await response.text());
      assert.deepEqual((await fs.readFile(launchLog, "utf8")).trimEnd().split("\n").slice(-3), [
        "-b", bundle, await fs.realpath(path.join(preview.dir, "retry")),
      ]);
    }
    await chatMenu("Parent & Children");
    await option("Set parent workspace…").click();
    await parentDialog.getByRole("combobox", { name: "Parent workspace" }).click();
    await page.getByRole("option", { name: primary.displayName, exact: true }).click();
    await parentDialog.getByRole("button", { name: "Save parent" }).click();
    await parentDialog.waitFor({ state: "hidden" });
    await chatMenu("Parent & Children");
    await option("Open Parent Workspace").click();
    await page.waitForURL(url => new URLSearchParams(url.hash.slice(1)).get("ws") === primary.id);
    await chatMenu("Parent & Children");
    await option("Change parent workspace…").click();
    const changeParent = page.getByRole("dialog", { name: "Change parent workspace" });
    await changeParent.getByRole("combobox", { name: "Parent workspace" }).click();
    await page.getByRole("option", { name: "Split panes", exact: true }).click();
    await changeParent.getByRole("button", { name: "Save parent" }).click();
    await changeParent.waitFor({ state: "hidden" });
    assert.equal((await retryWorkspace()).parentId, "layout");
    await chatMenu("Parent & Children");
    const detached = page.waitForResponse(response => response.url().endsWith("/api/workspace/detach-parent"));
    await option("Remove from parent").click();
    assert.ok(!(await (await detached).json()).parentId);
    await chatMenu("Hand off to agent");
    const handoff = page.waitForResponse(response => response.url().endsWith("/api/thread/handoff"));
    await option("Second fake agent").click();
    const handoffResponse = await handoff;
    assert.ok(handoffResponse.ok(), await handoffResponse.text());
    const target = await handoffResponse.json();
    assert.notEqual(target.thread.id, chatId);
    assert.equal(target.thread.workspaceId, "retry");
    assert.equal(target.thread.provider, "second-fake");
    assert.equal(target.turns.length, 0);
    const transferred = side.locator('[data-sidebar-chat="' + target.thread.id + '"]');
    await transferred.waitFor();
    await page.waitForURL(url => new URLSearchParams(url.hash.slice(1)).get("tab") === "chat:" + target.thread.id);
    const composer = page.locator("[data-native-chat-prompt-editor]:not([data-parked] *, .chat-layer[inert] *):visible");
    await composer.fill("Continue from the sidebar");
    await composer.press("Enter");
    await page.getByText("Echo: Continue from the sidebar", { exact: true }).waitFor();
    await transferred.click({ button: "right" });
    await option("Hand off to agent").hover();
    await option("Fake agent").click();
    await page.locator("[data-native-chat-message-author='user']:not([data-parked] *, .chat-layer[inert] *):visible")
      .filter({ hasText: /Recent saved chat context:[\s\S]*## User\s+Continue from the sidebar/ }).first().waitFor();
    await page.locator('[data-native-chat-root][data-native-chat-working="false"]:not([data-parked] *, .chat-layer[inert] *):visible').waitFor();
    await emptyChat.click();
    await chatMenu();
    await page.getByRole("menuitem", { name: "Rename chat" }).click();
    const chatName = page.getByLabel("Chat name");
    await chatName.fill("я".repeat(201));
    assert.ok(await page.getByRole("button", { name: "Save", exact: true }).isDisabled());
    await chatName.fill("я🚀".repeat(100));
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await emptyChat.getByText("я🚀".repeat(100), { exact: true }).waitFor();
    assert.equal((await post("thread/get", { id: chatId })).thread.title, "я🚀".repeat(100));
    await chatMenu();
    await option("Rename chat").click();
    await chatName.fill("Renamed session");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await chat("Renamed session").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Archive chat" }).click();
    await chat("Renamed session").waitFor({ state: "hidden" });
    await page.locator('[data-tab-id="chat:' + chatId + '"]').waitFor({ state: "detached" });
    assert.equal((await post("thread/get", { id: chatId })).thread.archived, true);
    const deleteId = await chat("Delete this chat").getAttribute("data-sidebar-chat");
    await chat("Delete this chat").click();
    await chat("Delete this chat").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Delete chat…" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete chat" }).click();
    await chat("Delete this chat").waitFor({ state: "hidden" });
    await page.locator('[data-tab-id="chat:' + deleteId + '"]').waitFor({ state: "detached" });
    const deleted = await page.request.post(preview.url + "/api/thread/get", { data: { id: deleteId } });
    assert.equal(deleted.ok(), false);
    for (const label of ["Working", "Needs attention", "Unread", "Failed"])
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
    const sleepingBatch = side.getByRole("button", { name: "Sleeping · 2" });
    await sleepingBatch.waitFor();
    if (await sleepingBatch.getAttribute("aria-expanded") === "false") await sleepingBatch.click();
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
    const layoutRevealed = () => {
      const card = document.querySelector('[data-card="layout"]');
      const sidebar = card?.closest(".ws-scroll");
      const surface = card?.closest(".ws-card");
      if (!sidebar || !surface) return false;
      const bounds = surface.getBoundingClientRect();
      const viewport = sidebar.getBoundingClientRect();
      return bounds.top >= viewport.top && bounds.bottom <= viewport.bottom &&
        surface.getAnimations().some((animation) => animation.id === "reveal-current-workspace");
    };
    await revealCurrent(page);
    await card("layout").waitFor();
    await page.waitForFunction(layoutRevealed);
    const pinned = side.getByRole("button", { name: "Pinned", exact: true });
    await pinned.click();
    await card("layout").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Pin workspace", exact: true }).click();
    await card("layout").waitFor({ state: "hidden" });
    assert.equal(await pinned.getAttribute("aria-expanded"), "false");
    assert.equal(await side.getByRole("button", { name: "Reveal current workspace", exact: true }).count(), 0);
    if (shots) await side.screenshot({ path: path.join(shots, "pinned-collapsed.png") });
    await revealCurrent(page);
    await page.waitForFunction(layoutRevealed);
    assert.equal(await pinned.getAttribute("aria-expanded"), "true");
    await post("workspace/update", { id: "layout", patch: { isPinned: false } });

    const existing = (await post("workspaces/list")).length;
    await insert(
      Array.from({ length: 300 - existing }, (_, i) =>
        row(projects[2], "bench-" + i, "Workspace " + i, { manualOrder: i }),
      ),
    );
    await page.reload();
    await side.locator("[data-index]").first().waitFor();
    await side.locator(".ws-scroll").evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await card("layout").waitFor({ state: "hidden" });
    await revealCurrent(page);
    await page.waitForFunction(layoutRevealed);
    if (shots) await side.screenshot({ path: path.join(shots, "reveal-current.png") });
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
    await preview?.close();
    await fs.rm(launcher, { recursive: true, force: true });
  }
}
smoke().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
