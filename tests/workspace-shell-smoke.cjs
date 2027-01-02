const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { connectSpaces } = require("./lib/task-navigation.cjs");

const longPatch = [
  "-export const pageSize = 20;",
  "+export const pageSize = 50;",
  ...Array.from({ length: 2400 }, (_, i) => "+export const value" + i + " = " + i + ";"),
].join("\n");

const sessions = `
BEGIN;
DELETE FROM queue;
UPDATE threads SET status='completed' WHERE id='search';
UPDATE turns SET status='completed', ended_at=started_at WHERE thread_id='search';
UPDATE items SET seq_order=8 WHERE id='answer';
UPDATE items SET seq_order=7, payload_json=json_set(payload_json,'$.changes[0].diff','${longPatch}') WHERE id='change';
INSERT INTO items(id,thread_id,turn_id,seq_order,kind,status,payload_json)
VALUES ('intro','search','turn-search',3,'assistant_message','completed','{"text":"I found the default size."}');
UPDATE workspaces SET data=json_set(data,'$.isPinned',json('false')) WHERE id='pagination';
UPDATE settings SET value=json_set(value,'$.confirmClosePinnedTab',json('true')) WHERE key='app';
WITH chats(id,ws,title,provider) AS (VALUES
 ('shortcuts','pagination','Keyboard shortcuts','claude'),
 ('quota','atlas-main','Provider limits','antigravity'),
 ('import','beacon-main','Import requests','codex'),
 ('notes','beacon-main','Release notes','claude'),
 ('history','atlas-main','Closed session','codex'))
INSERT INTO threads(id,workspace_id,repo,worktree,branch,title,provider,model,status,settings_json,created_at,updated_at)
SELECT c.id,c.ws,p.path,w.path,w.branch,c.title,c.provider,'example','completed','{}',strftime('%Y-%m-%dT%H:%M:%SZ','now'),strftime('%Y-%m-%dT%H:%M:%SZ','now')
FROM chats c
JOIN workspaces w ON w.id=c.ws JOIN projects p ON p.id=w.project_id;
UPDATE threads SET status='running' WHERE id='shortcuts';
UPDATE workspaces SET data=json_set(data,'$.isMuted',json('true')) WHERE id='beacon-main';
UPDATE threads SET model='gpt-5.5' WHERE id='import';
UPDATE threads SET status='idle', model='claude-sonnet-5-5' WHERE id='notes';
INSERT INTO workspace_layouts(workspace_id,layout_json,updated_at)
SELECT workspace_id,json_object('root',json_object('type','leaf','groupId','main'),'activeGroupId','main',
'groups',json_array(json_object('id','main','worktreeId',workspace_id,'activeTabId','chat:'||MIN(id),'tabOrder',json_group_array('chat:'||id))),
'tabs',json_group_array(json_object('id','chat:'||id,'groupId','main','worktreeId',workspace_id,'contentType','agent-session','entityId',id,'label',title,'isPinned',json(iif(id='notes','true','false')),'createdAt',1794378400000,'sortOrder',0))),strftime('%Y-%m-%dT%H:%M:%SZ','now')
FROM threads WHERE id IN ('quota','import','notes') GROUP BY workspace_id;
UPDATE workspace_layouts SET layout_json=json_insert(layout_json,'$.groups[0].tabOrder[#]','chat:shortcuts','$.tabs[#]',json_object('id','chat:shortcuts','groupId','main','worktreeId','pagination','contentType','agent-session','entityId','shortcuts','label','Keyboard shortcuts','createdAt',1794378410000,'sortOrder',3)) WHERE workspace_id='pagination';
COMMIT;`;

const manySessions = `
BEGIN;
WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<120)
INSERT INTO threads(id,workspace_id,repo,worktree,branch,title,provider,model,status,settings_json,created_at,updated_at)
SELECT printf('session-%03d',n),'harbor-main',path,path,'main',printf('Session %03d',n),'codex','example','completed','{}',added_at,added_at FROM seq CROSS JOIN projects WHERE id='harbor';
INSERT OR REPLACE INTO workspace_layouts(workspace_id,layout_json,updated_at)
SELECT workspace_id,json_object('root',json_object('type','leaf','groupId','main'),'activeGroupId','main',
'groups',json_array(json_object('id','main','worktreeId',workspace_id,'activeTabId','chat:session-001','tabOrder',json_group_array('chat:'||id))),
'tabs',json_group_array(json_object('id','chat:'||id,'groupId','main','worktreeId',workspace_id,'contentType','agent-session','entityId',id,'label',title,'createdAt',1794378400000,'sortOrder',cast(substr(id,9) as integer)))),max(created_at)
FROM threads WHERE workspace_id='harbor-main' GROUP BY workspace_id;
COMMIT;`;

const readingHistory = `
BEGIN;
WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<400)
INSERT INTO turns(id,thread_id,turn_index,status,started_at,ended_at)
SELECT 'read-'||i,'notes',i,'completed',strftime('%Y-%m-%dT%H:%M:%SZ','now','-'||(802-2*i)||' minutes'),
strftime('%Y-%m-%dT%H:%M:%SZ','now','-'||(801-2*i)||' minutes') FROM n;
WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<800)
INSERT INTO items(id,thread_id,turn_id,seq_order,kind,status,payload_json)
SELECT 'line-'||i,'notes','read-'||((i+1)/2),i,iif(i%2,'user_message','assistant_message'),'completed',
json_object('text', printf('Message %04d · ', i) || CASE WHEN i=600
THEN replace(hex(zeroblob(9000)), '00', 'Checked the release build and all dependent modules in the workspace. ')
ELSE CASE i%4
WHEN 0 THEN 'Verify that the current message keeps its position when the user changes projects and opens a different session.'
WHEN 1 THEN 'How do I restore my previous session and all my files in their original project?'
WHEN 2 THEN 'Inspect release items'
ELSE 'Please keep my open files and messages on the original branch. I also need to restore tabs from a different project and recover an unsent draft.' END END)
FROM n;
COMMIT;`;

const manyProjects = `
BEGIN;
WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<200)
INSERT INTO projects(id,data)
SELECT 'folder-'||n,json_object('id','folder-'||n,'kind','folder','path',path||'/pkg-'||n,'displayName','Project '||n,'sortOrder',n+4,'addedAt',added_at) FROM seq CROSS JOIN projects WHERE id='harbor';
INSERT INTO workspaces(id,data)
SELECT id||'-main',json_object('id',id||'-main','kind','folder','projectId',id,'isMain',json('true'),'path',path,'displayName',display_name,'isArchived',json('false'),'setupState','ready','lastActivityAt',added_at,'createdAt',added_at) FROM projects WHERE kind='folder';
COMMIT;`;

async function revealCurrent(page) {
  await page.getByRole("button", { name: "Filter workspace visibility", exact: true }).click();
  await page.getByRole("menuitem", { name: "Show current session", exact: true }).click();
}

async function checkTitlebar(page, header) {
  const buttons = await page.locator(`.shell-titlebar button, ${header} .shell-history button`).evaluateAll(items => items.map((button) => {
    const box = button.getBoundingClientRect();
    const icon = button.querySelector("svg")?.getBoundingClientRect();
    return {
      name: button.ariaLabel,
      size: box.width,
      height: box.height,
      dx: icon ? icon.x + icon.width / 2 - box.x - box.width / 2 : 0,
      dy: icon ? icon.y + icon.height / 2 - box.y - box.height / 2 : 0,
    };
  }));
  assert.deepEqual(buttons.map(button => button.name), ["Space: My space", "Search", "Toggle sidebar", "Go back", "Go forward"]);
  assert.equal(await page.locator(".ws-sidebar .shell-history").count(), 0);
  for (const button of buttons.filter(button => button.name)) {
    assert.ok(button.size >= 28 && button.height >= 28, JSON.stringify(button));
    if (Math.abs(button.size - button.height) < 1)
      assert.ok(Math.max(Math.abs(button.dx), Math.abs(button.dy)) < 0.6, JSON.stringify(button));
  }
}

async function checkPrompt(page, prompt) {
  const hint = page.locator(".native-chat-prompt-hint:not([data-parked] *, .chat-layer[inert] *):visible > span").first();
  await prompt.blur();
  const { x } = await hint.boundingBox();
  await prompt.click();
  assert.equal((await hint.boundingBox()).x, x, "Clicking the empty prompt moved the placeholder");
  const caret = await prompt.evaluate((el) => {
    const hint = el.closest(".native-chat-prompt").querySelector(".native-chat-prompt-hint");
    const marker = getComputedStyle(hint, "::before");
    return {
      editing: document.activeElement === el && el.contains(getSelection()?.anchorNode),
      extra: marker.content !== "none",
      color: getComputedStyle(el).caretColor,
      gap: parseFloat(getComputedStyle(hint).paddingInlineStart),
    };
  });
  assert.ok(caret.editing && !caret.extra && caret.color !== "rgba(0, 0, 0, 0)" && caret.gap >= 3, JSON.stringify(caret));
  await page.keyboard.type("draft");
  assert.equal(await prompt.innerText(), "draft");
  assert.equal(await page.locator(".native-chat-prompt-hint:not([data-parked] *, .chat-layer[inert] *):visible").count(), 0);
  await prompt.fill("");
  const context = page.locator("[data-native-chat-context-usage]:not([data-parked] *, .chat-layer[inert] *):visible");
  const filled = await context.getAttribute("data-native-chat-context-usage");
  assert.ok((await context.innerText()).includes(filled + "%"));
}

async function smoke(engine) {
  const preview = await startTempPreview("soviff-workspace-shell-", process.env, { fixture: "demo" });
  await connectSpaces(preview.url, { Jira: "site", GitHub: "cli" });
  let browser;
  try {
    const dir = (await fs.readdir(preview.state)).find((p) => p.startsWith("demo-"));
    const database = path.join(preview.state, dir, "soviff.db");
    const seed = (sql) => execFileSync("sqlite3", [database], { input: "PRAGMA trusted_schema=ON;PRAGMA busy_timeout=5000;" + sql });
    seed(sessions);
    await Promise.all(Array.from({ length: 136 }, (_, n) =>
      fs.writeFile(path.join(preview.state, dir, "pagination", "client-" + n + ".ts"), "export const test = true;"),
    ));
    browser = await engine.launch();
    const page = await browser.newPage({ viewport: { width: 1360, height: 844 }, locale: "en-US", reducedMotion: "reduce" });
    page.setDefaultTimeout(7500);
    const errors = [];
    const layouts = [];
    const orders = [];
    const lists = [];
    let gitAttempts = 0;
    await page.route("**/api/git/state", async (route) => {
      if (++gitAttempts === 1) {
        await route.fulfill({ status: 409, json: { code: "git_checkout_changed", error: "Checkout changed" } });
      } else await route.continue();
    });
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (req) => {
      if (req.url().endsWith("/workspace/layout/get")) layouts.push(req.postDataJSON().workspaceId);
      if (req.url().endsWith("/projects/reorder")) orders.push(req.postDataJSON().ids);
      if (req.url().endsWith("/threads/list")) lists.push(req.postDataJSON());
    });
    const output = process.env.REVIEW_SCREENSHOTS;
    const shot = async (name) => {
      if (!output) return;
      await fs.mkdir(output, { recursive: true });
      await page.screenshot({ animations: "disabled", path: path.join(output, name + ".png") });
    };
    const btn = (parent, name) => parent.getByRole("button", { name, exact: true });
    const side = page.locator(".ws-sidebar");
    const nav = side;
    const scroll = side.locator(".ws-scroll");
    const project = (id) => side.locator('[data-row="' + id + '"] .ws-project-title');
    const chat = (id) => side.locator('[data-sidebar-chat="' + id + '"]');
    const close = async (id) => {
      await chat(id).hover();
      await side.locator('[data-row="chat:' + id + '"] .ws-chat-close').click();
    };
    const prompt = page.locator("[data-native-chat-prompt-editor]:not([data-parked] *, .chat-layer[inert] *):visible");
    const waitFrame = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    const key = async (selector, shortcut) => {
      await selector.press(shortcut);
      await waitFrame();
    };
    await page.goto(preview.url);
    await prompt.waitFor();
    await chat("import").waitFor();
    await chat("search").waitFor();
    await side.waitFor({ state: "attached" });
    const sidebarBox = await side.boundingBox();
    assert.equal(sidebarBox?.width, 272);
    assert.equal((await side.locator(".ws-catalog").boundingBox()).x, 0);
    assert.equal((await page.locator(".shell-titlebar").boundingBox()).height, 52);
    assert.equal((await page.locator(".shell-titlebar").boundingBox()).y, 0);
    assert.equal((await page.locator(".col-main").boundingBox()).x, sidebarBox.width);
    const dock = page.locator(".right-sidebar");
    const panels = await dock.getByRole("navigation", { name: "Workspace panels" }).locator("[data-panel]").evaluateAll(items =>
      items.map(item => [item.getAttribute("aria-label"), item.textContent]));
    assert.deepEqual(panels, [["Files", ""], ["Git", ""], ["History", ""]]);
    await btn(dock, "Git").click();
    await dock.locator(".scm-scroll").waitFor();
    assert.ok(gitAttempts >= 2);
    await page.unroute("**/api/git/state");
    await checkTitlebar(page, ".workspace-tab-bar[data-lead]:visible");
    assert.equal(await btn(nav, "Limits and resources").count(), 0);
    const atlasActions = side.locator('[data-row="atlas"] :is(.ws-project-more, .ws-project-new)');
    const chevron = project("atlas").locator(".ws-project-chevron");
    const actionOpacity = () => atlasActions.evaluateAll(items => items.map(item => getComputedStyle(item).opacity));
    await page.mouse.move(900, 400);
    assert.deepEqual(await actionOpacity(), ["0", "0"]);
    assert.equal(await chevron.isVisible(), false);
    await project("atlas").hover();
    assert.deepEqual(await actionOpacity(), ["1", "1"]);
    await project("beacon").hover();
    assert.deepEqual(await actionOpacity(), ["0", "0"]);
    await project("atlas").hover();
    assert.equal(await project("atlas").locator(".ws-project-badge").evaluate(el => getComputedStyle(el).opacity), "1");
    assert.ok(await chevron.isVisible());
    assert.notEqual(await chevron.evaluate(el => getComputedStyle(el).transform), "none");
    assert.equal(await project("harbor").locator(".ws-project-chevron").count(), 0);
    assert.equal(await side.locator(".ws-chat-age, .ws-chat-model").count(), 0);
    assert.equal(await chat("search").locator(".ws-dot").count(), 0);
    await chat("search").locator(".ws-chat-title").hover();
    await page.waitForTimeout(720);
    const description = await chat("search").getAttribute("aria-description");
    assert.match(description, /gpt-5.5/);
    await page.getByRole("tooltip").filter({ hasText: "gpt-5.5" }).waitFor();
    const working = chat("shortcuts").locator('.ws-dot[data-state="working"]');
    const branchWorking = side.locator('[data-row="agents:pagination"] .ws-branch-heading .ws-dot[data-state="working"]');
    assert.ok(await branchWorking.isVisible());
    assert.equal(await side.locator('[data-row="agents:beacon-main"] .ws-branch-heading .ws-dot').count(), 0);
    await chat("shortcuts").hover();
    assert.equal(await working.isVisible(), false);
    await page.mouse.move(900, 420);
    assert.ok(await working.isVisible());
    assert.ok((await working.boundingBox()).x > (await chat("shortcuts").locator(".ws-chat-line > img").boundingBox()).x);
    assert.equal(await working.evaluate((el) => getComputedStyle(el).animationName), "none");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.waitForFunction(() => {
      const rings = document.querySelectorAll('.workspace-tab .agent-working-spinner, .ws-branch-heading .ws-dot[data-state="working"], .ws-session .ws-dot[data-state="working"]');
      return rings.length >= 3 && [...rings].every((ring) => ring.getAnimations()[0]?.startTime === 0);
    });
    const animation = await working.evaluate((el) => {
      const [spin] = el.getAnimations();
      const duration = spin.effect.getTiming().duration;
      spin.pause();
      spin.currentTime = duration / 4;
      const matrix = new DOMMatrix(getComputedStyle(el).transform);
      spin.play();
      return { duration, quarterTurn: matrix.b };
    });
    assert.ok(animation.duration >= 1400 && animation.duration <= 2200 && animation.quarterTurn > 0.99, JSON.stringify(animation));
    await page.emulateMedia({ reducedMotion: "reduce" });
    await checkPrompt(page, prompt);
    const actions = dock.locator(".rs-section-actions:has([data-index-action])").first();
    await actions.hover();
    await btn(actions, "View all").hover();
    await page.getByRole("tooltip", { name: "View all", exact: true }).waitFor();
    const fits = await actions.locator("button").evaluateAll((buttons) =>
      buttons.every((button) => button.scrollWidth <= button.clientWidth && button.scrollHeight <= button.clientHeight),
    );
    assert.ok(fits, "Source control actions must fit inside their buttons");
    assert.equal(await btn(dock, "Git").getAttribute("aria-pressed"), "true");
    assert.deepEqual(layouts, ["pagination"]);
    assert.equal(await side.locator("[data-sidebar-chat]").count(), 5);
    assert.equal(await chat("history").count(), 0);
    const active = page.url();
    for (const [id, provider] of [["search", "codex"], ["shortcuts", "claude"], ["quota", "antigravity"]]) {
      const icon = chat(id).locator(".ws-chat-line > img");
      assert.equal(await icon.getAttribute("src"), "/agents/" + provider + ".svg");
      await icon.evaluate(img => img.decode());
    }
    const chatIcon = async id => (await chat(id).locator(".ws-chat-line > img").boundingBox()).x;
    assert.equal(await chat("shortcuts").locator(".ws-chat-trailing .ws-dot").count(), 1);
    assert.equal(await chat("quota").locator(".ws-chat-trailing .ws-dot").count(), 0);
    assert.equal(await chatIcon("search"), await chatIcon("quota") + 14, "worktree chats sit one step deeper than chats of the main folder");
    const branch = side.locator('[data-row="agents:pagination"] .ws-branch-heading');
    assert.equal(await branch.locator(".ws-chat-branch").innerText(), "pagination");
    assert.equal(await branch.locator(".ws-review").innerText(), "#42");
    assert.ok((await branch.boundingBox()).y < (await chat("search").boundingBox()).y);
    const titleX = async id => Math.round((await chat(id).locator(".ws-chat-title").boundingBox()).x);
    assert.equal(await titleX("search"), await titleX("shortcuts"));
    assert.equal(await titleX("search"), await titleX("quota") + 14);
    assert.match(await chat("shortcuts").getAttribute("aria-description"), /pagination/);
    const selectedRows = () => side.locator(".ws-chat-row[data-current] [data-sidebar-chat]").evaluateAll(items =>
      items.map(item => item.dataset.sidebarChat));
    assert.deepEqual(await selectedRows(), ["search"]);
    assert.equal(await side.locator("[data-workspace-part]").count(), 0);
    const checkProjectScroll = async () => {
      const header = side.locator('[data-row="atlas"]');
      const first = side.locator('[data-row="agents:pagination"]');
      const last = side.locator('[data-row="chat:shortcuts"]');
      const row = await last.boundingBox();
      const height = row.y + row.height - (await header.boundingBox()).y;
      const start = (await header.boundingBox()).y - (await scroll.boundingBox()).y + await scroll.evaluate(el => el.scrollTop);
      await scroll.evaluate((el, { height, start }) => {
        el.style.maxHeight = Math.ceil(height) + "px";
        el.scrollTop = start + 14;
      }, { height, start });
      await waitFrame();
      const projectHeader = await header.boundingBox();
      assert.equal(await scroll.evaluate(el => el.scrollTop), Math.round(start + 14));
      const heading = scroll.locator("[data-sticky-parent]");
      const inset = await heading.count() ? (await heading.boundingBox()).height : 0;
      assert.equal(projectHeader.y, (await scroll.boundingBox()).y + inset);
      assert.ok(projectHeader.y + projectHeader.height <= (await first.boundingBox()).y);
      await scroll.evaluate((el, { height, start }) => {
        el.style.maxHeight = Math.floor(height - 30) + "px";
        el.scrollTop = start + height - 39;
      }, { height, start });
      await waitFrame();
      assert.equal(await header.getAttribute("data-sticky-section"), "true");
      assert.equal(await last.getAttribute("data-workspace-end"), "true");
      await scroll.evaluate((el, y) => { el.scrollTop = y; }, start);
      await waitFrame();
      assert.equal(await header.getAttribute("data-sticky-section"), "true");
      await scroll.evaluate(el => {
        el.style.removeProperty("max-height");
        el.scrollTop = 0;
      });
      await waitFrame();
    };
    await checkProjectScroll();
    const sidebarView = async (name) => {
      await btn(side, "Filter workspace visibility").click();
      await page.getByRole("menuitemcheckbox", { name, exact: true }).click();
    };
    await sidebarView("Workspace details");
    const pagination = side.locator('.ws-card:has([data-card="pagination"])');
    const toggleChats = pagination.locator(".ws-agents-toggle");
    await toggleChats.waitFor();
    assert.equal(await toggleChats.innerText(), "2 agents");
    assert.equal(await side.locator('.ws-card:has([data-card="atlas-main"]) .ws-agents-toggle').count(), 0);
    await toggleChats.click();
    await chat("search").waitFor({ state: "detached" });
    assert.equal(await toggleChats.getAttribute("aria-expanded"), "false");
    assert.equal(await toggleChats.innerText(), "+1");
    assert.equal(await toggleChats.locator(".ws-agents-summary > :is(img, svg)").count(), 1);
    assert.equal(await chat("import").count(), 1);
    assert.equal(page.url(), active);
    await key(toggleChats, "ArrowRight");
    await chat("shortcuts").waitFor();
    await key(toggleChats, "ArrowLeft");
    await chat("shortcuts").waitFor({ state: "detached" });
    await revealCurrent(page);
    await chat("shortcuts").waitFor();
    await sidebarView("Open sessions");
    await side.locator('[data-sidebar-chat="search"]').waitFor();
    const beaconToggle = side.locator('[data-row="agents:beacon-main"] .ws-agents-toggle');
    const sessionToggleOpacity = () => beaconToggle.evaluate(el => getComputedStyle(el).opacity);
    await page.mouse.move(900, 400);
    const panel = await beaconToggle.boundingBox();
    const heading = await project("beacon").boundingBox();
    assert.ok(panel.y >= heading.y + heading.height);
    assert.ok(panel.y + panel.height <= (await chat("import").boundingBox()).y);
    const label = await beaconToggle.locator("span").boundingBox();
    assert.equal(await side.locator('[data-row="agents:beacon-main"] .ws-branch-heading').count(), 0, "chats of the main folder follow the project without a branch heading");
    const projectNameX = await project("beacon").locator(".truncate").evaluate(el => el.getBoundingClientRect().x);
    assert.ok(Math.abs(label.x - projectNameX) <= 1, JSON.stringify({ label: label.x, project: projectNameX }));
    const positions = id => chat(id).evaluate(el =>
      [".ws-chat-line > img", ".ws-chat-title", ".lucide-bell-off"]
        .map(selector => el.querySelector(selector).getBoundingClientRect().x));
    assert.match(await chat("import").getAttribute("aria-description"), /gpt-5.5/);
    assert.match(await chat("notes").getAttribute("aria-description"), /sonnet/);
    assert.equal(await chat("notes").locator(".ws-chat-trailing > *").count(), 0);
    const beforeHover = await positions("import");
    assert.ok(Math.abs(beforeHover[0] - label.x) <= 1);
    assert.ok(beforeHover.every((x, index) => !index || x > beforeHover[index - 1]));
    for (const id of ["import", "notes"]) {
      assert.deepEqual(await positions(id), beforeHover);
      await chat(id).hover();
      assert.deepEqual(await positions(id), beforeHover);
    }
    assert.equal(await sessionToggleOpacity(), "1");
    assert.equal(await beaconToggle.innerText(), "2 agents");
    await project("beacon").hover();
    assert.equal(await side.locator(".ws-project .ws-agents-toggle").count(), 0);
    assert.equal(await sessionToggleOpacity(), "1");
    assert.equal(await beaconToggle.innerText(), "2 agents");
    const toggleOffset = async () => (await beaconToggle.boundingBox()).y - (await project("beacon").boundingBox()).y;
    for (let i = 0; i < 2; i++) {
      await beaconToggle.click();
      await chat("import").waitFor({ state: "detached" });
      assert.equal(await beaconToggle.getAttribute("aria-expanded"), "false");
      assert.equal(await beaconToggle.innerText(), "+1");
      assert.equal(await beaconToggle.locator(".ws-agents-summary > :is(img, svg)").count(), 1);
      assert.equal(await toggleOffset(), panel.y - heading.y);
      await beaconToggle.click();
      await chat("import").waitFor();
      assert.equal(await beaconToggle.getAttribute("aria-expanded"), "true");
      assert.equal(await beaconToggle.innerText(), "2 agents");
      assert.equal(await toggleOffset(), panel.y - heading.y);
    }
    await page.mouse.move(900, 400);
    const tab = engine === webkit && process.platform === "darwin" ? "Alt+Tab" : "Tab";
    await key(btn(side, "New chat in Beacon"), tab);
    assert.ok(await beaconToggle.evaluate(el => el === document.activeElement));
    await key(beaconToggle, "ArrowLeft");
    await chat("import").waitFor({ state: "detached" });
    await key(beaconToggle, "ArrowRight");
    await chat("import").waitFor();
    const setPinned = async (id, value) => {
      await project(id).hover();
      await side.locator('[data-row="' + id + '"] .ws-project-more').click();
      await page.getByRole("menuitem", { name: value ? "Pin project" : "Unpin project", exact: true }).click();
      await waitFrame();
    };
    const dragProject = async (from, to) => {
      await project(from).scrollIntoViewIfNeeded();
      const a = await project(from).boundingBox();
      const b = await project(to).boundingBox();
      await page.mouse.move(a.x + 39, a.y + 12);
      await page.mouse.down();
      await page.mouse.move(a.x + 39, a.y + 25, { steps: 4 });
      await page.mouse.move(b.x + 39, b.y + 6, { steps: 10 });
      for (let aimed = b.y, moved = true; moved;) {
        await page.waitForTimeout(100);
        const { y } = await project(to).boundingBox();
        moved = y !== aimed;
        aimed = y;
        if (moved) await page.mouse.move(b.x + 39, y + 6, { steps: 4 });
      }
      await waitFrame();
      const preview = side.locator(".ws-project-overlay");
      assert.equal(await preview.locator(".truncate").innerText(), await project(from).locator(".truncate").innerText());
      assert.equal(await preview.locator("button, .ws-project-chevron, .ws-sort-row").count(), 0);
      assert.equal(await side.locator(".ws-overlay").count(), 0);
      const source = await scroll.locator("[data-project-drag-source]").evaluateAll(rows => rows.map(row => row.dataset.row));
      assert.deepEqual(source, from === "beacon" ? ["beacon", "agents:beacon-main", "chat:import", "chat:notes"] : [from]);
      assert.equal(await project(from).evaluate(el => getComputedStyle(el.closest(".ws-sort-row")).opacity), "0.3");
      await page.mouse.up();
      await waitFrame();
      assert.equal(await side.locator(".ws-project-overlay, [data-project-drag-source]").count(), 0);
    };
    const firstProjects = async (expected) => page.waitForFunction((names) =>
      [...document.querySelectorAll(".ws-project-title .truncate")].map((e) => e.innerText).join() === names.join(), expected);
    await setPinned("atlas", true);
    await dragProject("harbor", "atlas");
    await firstProjects(["Atlas", "Harbor", "Beacon"]);
    assert.deepEqual(orders, [["atlas", "harbor", "beacon"]]);
    await dragProject("harbor", "atlas");
    assert.equal(orders.length, 1);
    await dragProject("beacon", "harbor");
    await firstProjects(["Atlas", "Beacon", "Harbor"]);
    assert.deepEqual(orders.at(-1), ["atlas", "beacon", "harbor"]);
    await setPinned("atlas", false);
    assert.equal(page.url(), active);
    const turn = page.locator('button[data-native-chat-turn-status="settled"]:not([data-parked] *, .chat-layer[inert] *):visible').first();
    await turn.click();
    const patch = page.locator('[data-native-chat-diff-card="index.ts"]');
    const patchToggle = patch.getByRole("button", { expanded: false });
    await patchToggle.click();
    await patch.locator('[data-native-chat-diff-line="add"]').filter({ hasText: "pageSize = 50" }).waitFor();
    const body = patch.locator(".chat-patch-body");
    const lines = body.locator("[data-native-chat-diff-line]");
    await lines.filter({ hasText: "pageSize = 50" }).locator(".shiki-tok").first().waitFor();
    await lines.filter({ hasText: "pageSize = 20" }).locator(".shiki-tok").first().waitFor();
    assert.ok(await lines.count() < 80);
    await body.hover();
    await page.mouse.wheel(0, 100000);
    await lines.filter({ hasText: "value2399" }).waitFor();
    await lines.filter({ hasText: "value2399" }).locator(".shiki-tok").first().waitFor();
    assert.ok(await lines.count() < 80);
    await body.evaluate((el) => { el.scrollTop = 0; });
    await lines.filter({ hasText: "pageSize = 50" }).waitFor();
    await page.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          write: async ([item]) => { window.copiedPatch = await (await item.getType("text/plain")).text(); },
          writeText: async (text) => { window.copiedPatch = text; },
        },
      });
    });
    await btn(patch, "Copy diff").click();
    await btn(patch, "Copied").waitFor();
    assert.equal(await page.evaluate(() => window.copiedPatch), longPatch);
    await btn(patch, "Open file").click();
    await page.getByRole("tab", { name: "index.ts", selected: true }).waitFor();
    await chat("search").click();
    await page.waitForURL(active);
    const checkExpanded = async () => {
      await patch.getByRole("button", { expanded: true }).waitFor();
      assert.equal(await turn.getAttribute("aria-expanded"), "true");
      await patch.locator('[data-native-chat-diff-line="add"]').filter({ hasText: "pageSize = 50" }).waitFor();
    };
    await checkExpanded();
    const beforeClose = await page.locator('.workspace-tab-bar [role="tab"]').allTextContents();
    await close("search");
    await chat("search").waitFor({ state: "detached" });
    const undoNotice = page.locator(".compact-undo-toast");
    const undoButton = btn(undoNotice, "Reopen tab");
    await undoButton.waitFor();
    const toastBox = await undoNotice.boundingBox();
    assert.ok(toastBox.width <= 210 && toastBox.height <= 40, JSON.stringify(toastBox));
    await undoButton.click();
    await page.waitForURL(active);
    await checkExpanded();
    assert.deepEqual(await page.locator('.workspace-tab-bar [role="tab"]').allTextContents(), beforeClose);
    await nav.locator('[data-task-source="jira"]').click();
    await page.locator(".tasks-page").waitFor();
    await page.setViewportSize({ width: 1360, height: 610 });
    await waitFrame();
    await checkTitlebar(page, ".section-header");
    await page.setViewportSize({ width: 1360, height: 844 });
    await btn(page.locator(".section-header"), "Go back").click();
    await page.waitForURL(active);
    await checkExpanded();
    await patch.getByRole("button", { expanded: true }).click();
    await patchToggle.waitFor();
    await turn.click();
    await prompt.fill("Draft while the project is folded");
    await project("atlas").click();
    await chat("search").waitFor({ state: "detached" });
    assert.equal(await project("atlas").getAttribute("aria-expanded"), "false");
    assert.equal(await chat("import").count(), 1);
    assert.equal(page.url(), active);
    assert.deepEqual(await selectedRows(), []);
    assert.equal(await project("beacon").locator(".ws-project-badge").innerText(), "BE");
    assert.equal(await project("atlas").locator(".ws-project-preview").count(), 0);
    assert.equal(await side.locator('[data-row="atlas"]').evaluate(el => el.offsetHeight), 32);
    assert.equal(await prompt.innerText(), "Draft while the project is folded");
    assert.equal(await side.locator('[data-row="atlas"] .ws-project-count').count(), 0);
    const atlasPanel = side.locator('[data-row="agents:pagination"] .ws-agents-toggle');
    assert.equal(await atlasPanel.count(), 0);
    await project("atlas").hover();
    assert.equal(await chevron.evaluate(el => getComputedStyle(el).transform), "none");
    await chevron.click();
    await chat("search").waitFor();
    await project("atlas").hover();
    await atlasPanel.click();
    await chat("search").waitFor({ state: "detached" });
    assert.equal(await project("atlas").getAttribute("aria-expanded"), "true");
    await project("atlas").click();
    await atlasPanel.waitFor({ state: "detached" });
    await project("atlas").click();
    const foldedAtlas = btn(side, "Expand sessions in pagination");
    assert.equal(await foldedAtlas.innerText(), "+1");
    assert.equal(await foldedAtlas.locator(".ws-agents-summary > :is(img, svg)").count(), 1);
    await foldedAtlas.locator('[data-agent-state="working"]').waitFor();
    const expandedAtlas = btn(side, "Collapse sessions in pagination");
    await foldedAtlas.click();
    assert.equal(await expandedAtlas.innerText(), "2 agents");
    await chat("search").waitFor();
    assert.equal(page.url(), active);
    assert.equal(await prompt.innerText(), "Draft while the project is folded");
    await project("atlas").hover();
    await expandedAtlas.click();
    await revealCurrent(page);
    await chat("search").waitFor();
    await project("atlas").click();
    await atlasPanel.waitFor({ state: "detached" });
    const controls = side.locator('[data-row="atlas"] :is(.ws-project-count, .ws-project-more, .ws-project-new)');
    const opacity = () => controls.evaluateAll(items => items.map(item => getComputedStyle(item).opacity));
    await page.mouse.move(900, 400);
    assert.deepEqual(await opacity(), ["0", "0"]);
    await project("atlas").hover();
    assert.deepEqual(await opacity(), ["1", "1"]);
    await btn(side, "Actions for Atlas").click();
    await page.getByRole("menuitem", { name: "Project settings" }).waitFor();
    await page.mouse.move(900, 400);
    await page.keyboard.press("Escape");
    await page.getByRole("menu").waitFor({ state: "hidden" });
    await waitFrame();
    assert.deepEqual(await opacity(), ["0", "0"]);
    await project("atlas").hover();
    await btn(side, "New chat in Atlas").click();
    await page.getByRole("menuitem", { name: "New worktree…" }).click();
    const newWorkspace = page.getByRole("dialog", { name: "New worktree" });
    await newWorkspace.waitFor();
    await page.mouse.move(900, 400);
    await page.keyboard.press("Escape");
    await newWorkspace.waitFor({ state: "hidden" });
    await waitFrame();
    assert.deepEqual(await opacity(), ["0", "0"]);
    await shot("folded");
    await page.reload();
    await prompt.waitFor();
    await chat("import").waitFor();
    assert.equal(await project("atlas").getAttribute("aria-expanded"), "false");
    assert.equal(await chat("search").count(), 0);
    assert.equal(await atlasPanel.count(), 0);
    await key(project("atlas"), "ArrowRight");
    await chat("quota").waitFor();
    await key(project("atlas"), "ArrowDown");
    assert.ok(await chat("quota").evaluate((el) => el === document.activeElement));
    await key(chat("quota"), "ArrowLeft");
    assert.ok(await project("atlas").evaluate((el) => el === document.activeElement));
    await key(project("atlas"), "ArrowLeft");
    await revealCurrent(page);
    await chat("search").waitFor();
    assert.equal(await project("atlas").getAttribute("aria-expanded"), "true");
    await close("notes");
    const confirm = page.getByRole("dialog", { name: "Close pinned tabs?" });
    await confirm.waitFor();
    await btn(confirm, "Cancel").click();
    await chat("notes").waitFor();
    await close("import");
    await chat("import").waitFor({ state: "detached" });
    assert.equal(page.url(), active);
    await undoButton.click();
    await chat("import").waitFor();
    await page.waitForURL(/ws=beacon-main.*tab=chat(%3A|:)import/);
    await chat("import").click({ button: "middle" });
    await chat("import").waitFor({ state: "detached" });
    await page.waitForURL(/ws=beacon-main.*tab=chat(%3A|:)notes/);
    await btn(dock, "History").click();
    const library = page.locator(".session-history");
    await btn(library, "Import requests").click();
    await chat("import").waitFor();
    await page.waitForURL(/ws=beacon-main.*tab=chat(%3A|:)import/);
    await page.getByText("Session closed", { exact: true }).waitFor({ state: "hidden", timeout: 1600 });
    await close("import");
    await chat("import").waitFor({ state: "detached" });
    await page.waitForURL(/ws=beacon-main.*tab=chat(%3A|:)notes/);
    await shot("closed-sessions");
    await btn(library, "Import requests").click();
    await chat("import").waitFor();
    await page.waitForURL(/ws=beacon-main.*tab=chat(%3A|:)import/);
    await page.getByText("Session closed", { exact: true }).waitFor({ state: "hidden", timeout: 1600 });
    assert.equal(await side.locator("[data-sidebar-chat]").count(), 5);
    await chat("search").click();
    await page.waitForURL(active);
    const toolbar = page.locator(".workspace-tab-bar:visible").first();
    assert.equal(await toolbar.locator(".workspace-path").count(), 0);
    await btn(page, "Toggle sidebar").click();
    const switchProject = async (value) => {
      await btn(toolbar, "Switch project").click();
      const search = page.getByPlaceholder("Find project").filter({ visible: true });
      await search.fill(value);
      await search.press("Enter");
      await search.waitFor({ state: "hidden" });
    };
    await switchProject("Beacon");
    await page.waitForURL(/ws=beacon-main.*tab=chat(%3A|:)import/);
    await switchProject("Atlas");
    await page.waitForURL(active);
    await btn(toolbar, "Switch workspace").click();
    await page.getByRole("menuitem", { name: "main", exact: true }).click();
    await page.waitForURL(/ws=atlas-main.*tab=chat(%3A|:)quota/);
    await btn(toolbar, "Switch workspace").click();
    await page.getByRole("menuitem", { name: "pagination", exact: true }).click();
    await page.waitForURL(active);
    await btn(page, "Toggle sidebar").click();
    const [defaultResponse] = await Promise.all([
      page.waitForResponse(response => response.url().endsWith("/chat/create")),
      project("harbor").click(),
    ]);
    const defaultChat = await defaultResponse.json();
    assert.equal(defaultChat.workspaceId, "harbor-main");
    assert.equal(defaultChat.provider, "codex");
    await chat(defaultChat.id).waitFor();
    await page.waitForURL(/ws=harbor-main.*tab=chat/);
    await page.locator('[data-workspace-layout="harbor-main"] [data-native-chat-prompt-editor]:not([data-parked] *, .chat-layer[inert] *):visible').waitFor();
    await project("harbor").click();
    await page.mouse.move(900, 400);
    await chat(defaultChat.id).waitFor({ state: "detached" });
    assert.deepEqual(await side.locator('[data-row="harbor"] :is(.ws-project-count, .ws-project-more, .ws-project-new)')
      .evaluateAll(items => items.map(item => getComputedStyle(item).opacity)), ["0", "0"]);
    await project("harbor").click();
    await chat(defaultChat.id).waitFor();
    assert.equal(await btn(toolbar, "New Terminal Tab").count(), 0);
    assert.equal(await btn(toolbar, "Workspace actions").count(), 0);
    await page.getByRole("button", { name: "New tab", exact: true }).last().click();
    await page.getByRole("group", { name: "New tab actions" }).getByRole("menuitem", { name: "New Terminal", exact: true }).click();
    await page.locator('[data-workspace-layout="harbor-main"] .terminal-pane:visible').first().waitFor();
    await chat("search").click();
    await page.waitForURL(active);
    const files = dock.locator(".rs-files");
    const git = dock.locator(".rs-git");
    const fileList = files.locator(".rs-scroll");
    const gitList = git.locator(".scm-scroll");
    const checkPanel = async (name, list, top) => {
      await btn(dock, name).click();
      await list.waitFor();
      await page.waitForFunction(([selector, value]) => document.querySelector(selector)?.scrollTop === value,
        [name === "Files" ? ".rs-files .rs-scroll" : ".rs-git .scm-scroll", top]);
      const rendered = await list.locator("[data-index]").count();
      assert.ok(rendered > 0 && rendered < 80, String(rendered));
    };
    const checkPanels = async () => {
      await checkPanel("Files", fileList, 1222);
      await git.waitFor({ state: "hidden" });
      await checkPanel("Git", gitList, 1948);
      await files.waitFor({ state: "hidden" });
    };
    for (const [name, list, top] of [["Files", fileList, 1222], ["Git", gitList, 1948]]) {
      await btn(dock, name).click();
      await list.waitFor();
      await page.waitForFunction((selector) => document.querySelector(selector)?.scrollHeight > 2800,
        name === "Files" ? ".rs-files .rs-scroll" : ".rs-git .scm-scroll");
      await list.evaluate((el, value) => { el.scrollTop = value; }, top);
      await waitFrame();
    }
    await checkPanels();
    await btn(page, "Toggle right sidebar").click();
    await dock.waitFor({ state: "hidden" });
    await btn(page, "Toggle right sidebar").click();
    await checkPanels();
    await chat("import").click();
    await page.waitForURL(/ws=beacon-main/);
    await chat("search").click();
    await page.waitForURL(active);
    await checkPanels();
    await page.evaluate(() => localStorage.removeItem("split-diff-open"));
    await page.reload();
    await git.waitFor();
    assert.equal(await btn(dock, "Git").getAttribute("aria-pressed"), "true");
    await project("atlas").click();
    await side.locator('[data-row="atlas"] .ws-project-new').click();
    await page.getByRole("menuitem", { name: "pagination", exact: true }).hover();
    await page.getByRole("menuitem", { name: "main", exact: true }).click();
    const [creation] = await Promise.all([
      page.waitForResponse((response) => response.url().endsWith("/chat/create")),
      page.getByRole("menuitem", { name: "Codex", exact: true }).click(),
    ]);
    const created = await creation.json();
    assert.equal(created.workspaceId, "atlas-main");
    assert.equal(created.provider, "codex");
    await chat(created.id).waitFor();
    await page.waitForURL(/ws=atlas-main.*tab=chat/);
    const newPrompt = page.locator("[data-native-chat-prompt-editor]:focus");
    await newPrompt.waitFor({ timeout: 3000 });
    await page.keyboard.type("First draft");
    assert.equal(await newPrompt.innerText(), "First draft");
    await chat("search").click();
    await page.waitForURL(active);
    await shot("sessions");
    await page.setViewportSize({ width: 940, height: 640 });
    await dock.waitFor({ state: "hidden" });
    assert.ok((await page.locator(".col-main").boundingBox()).width > 600);
    await shot("compact");
    await page.setViewportSize({ width: 1360, height: 844 });
    await dock.waitFor();
    await project("atlas").click();
    const filter = async (term) => {
      await btn(side, "Filter workspace visibility").click();
      const menu = page.getByRole("menu");
      const bounds = await menu.boundingBox();
      assert.ok(bounds.width <= 240 && bounds.height <= 385, JSON.stringify(bounds));
      await menu.getByRole("menuitem", { name: "Filter by name" }).click();
      const input = side.getByRole("textbox", { name: "Filter workspaces" });
      await input.waitFor();
      await waitFrame();
      assert.ok(await input.evaluate((el) => el === document.activeElement));
      await input.fill(term);
      await menu.waitFor({ state: "detached" });
    };
    await filter("Keyboard shortcuts");
    await chat("shortcuts").waitFor();
    assert.equal(await side.locator("[data-sidebar-chat]").count(), 1);
    await page.keyboard.press("Escape");
    await chat("shortcuts").waitFor({ state: "detached" });
    assert.equal(await project("atlas").getAttribute("aria-expanded"), "false");
    await project("atlas").click();
    seed(manySessions);
    await page.reload();
    await chat("session-001").locator(".ws-chat-title").hover();
    await page.mouse.wheel(0, 540);
    await page.waitForFunction(() => document.querySelector(".ws-scroll").scrollTop > 400);
    await scroll.evaluate((el) => { el.scrollTop = 1428; });
    await waitFrame();
    await page.locator('[data-row="harbor"][data-sticky-section]').waitFor();
    await project("harbor").click();
    await page.waitForFunction(() => {
      const list = document.querySelector(".ws-scroll");
      const project = list.querySelector('[data-row="harbor"] .ws-project-title');
      return project?.getAttribute("aria-expanded") === "false" &&
        Math.abs(list.scrollTop - (list.scrollHeight - list.clientHeight)) <= 1 &&
        project.getBoundingClientRect().bottom <= list.getBoundingClientRect().bottom + 1;
    });
    assert.equal(await project("harbor").getAttribute("aria-expanded"), "false");
    await project("harbor").click();
    await chat("session-001").waitFor();
    await scroll.evaluate((el) => { el.scrollTop = 1844; });
    await waitFrame();
    const before = await scroll.evaluate((el) => el.scrollTop);
    assert.ok(before > 1000);
    await filter("Session 073");
    await chat("session-073").waitFor();
    assert.equal(await scroll.evaluate((el) => el.scrollTop), 0);
    await btn(side, "Clear filters").click();
    await waitFrame();
    const offset = await scroll.evaluate((el) => el.scrollTop);
    assert.ok(Math.abs(before - offset) <= 1, JSON.stringify({ before, offset }));
    await btn(page, "Toggle sidebar").click();
    await scroll.waitFor({ state: "detached" });
    assert.equal((await page.locator(".col-side").boundingBox()).width, 0);
    await btn(page, "Toggle sidebar").click();
    await scroll.waitFor();
    await waitFrame();
    const restored = await scroll.evaluate((el) => el.scrollTop);
    assert.ok(Math.abs(before - restored) <= 1, JSON.stringify({ before, restored }));
    seed(manyProjects);
    layouts.length = lists.length = 0;
    await page.reload();
    await chat("session-001").waitFor();
    await prompt.waitFor();
    const projectHeight = await side.locator(".ws-project").first().evaluate(el => el.offsetHeight);
    const sessionHeight = await chat("session-001").evaluate(el => el.closest(".ws-session").offsetHeight);
    assert.equal(projectHeight, 32);
    await page.waitForFunction(minHeight => document.querySelector(".ws-scroll").scrollHeight >= minHeight,
      200 * projectHeight + 120 * sessionHeight);
    await checkProjectScroll();
    const stats = await scroll.evaluate(async (el) => {
      let empty = 0, max = 0, maxOverflow = 0;
      const bounds = el.getBoundingClientRect();
      const headerHeight = el.querySelector(".ws-project").offsetHeight;
      for (let i = 0; i < 80; i++) {
        el.scrollTop = (el.scrollHeight - el.clientHeight) * i / 79;
        await new Promise(resolve => requestAnimationFrame(resolve));
        const rows = [...el.querySelectorAll("[data-row]:not(.ws-sticky)")];
        if (!rows.some(row => {
          const box = row.getBoundingClientRect();
          return box.top < bounds.bottom && box.bottom > bounds.top + headerHeight;
        })) empty++;
        max = Math.max(rows.length, max);
        maxOverflow = Math.max(el.scrollWidth - el.clientWidth, maxOverflow);
      }
      return { empty, max, maxOverflow };
    });
    assert.ok(stats.empty <= 1 && stats.max < 62 && !stats.maxOverflow, JSON.stringify(stats));
    await project("folder-200").waitFor();
    assert.deepEqual(layouts, ["pagination"]);
    assert.ok(lists.length <= 2 && lists.every((p) => !p.repo), JSON.stringify(lists));
    const startup = { ...stats, layouts: [...layouts], lists: [...lists] };
    await revealCurrent(page);
    await chat("search").waitFor();
    await page.waitForFunction(() => {
      const row = document.querySelector('[data-sidebar-chat="search"]')?.getBoundingClientRect();
      const bounds = document.querySelector(".ws-scroll").getBoundingClientRect();
      return row && row.top >= bounds.top && row.bottom <= bounds.bottom;
    });
    seed(readingHistory);
    const pendingKey = "soviff.pendingWorkspaceLayout.atlas-main";
    const readMain = async () => {
      const request = await page.request.post(preview.url + "/api/workspace/layout/get", { data: { workspaceId: "atlas-main" } });
      assert.ok(request.ok());
      return request.json();
    };
    const recovery = await readMain();
    const quota = recovery.tabs.find((tab) => tab.entityId === "quota");
    recovery.tabs.push({ ...quota, id: "chat:history", entityId: "history", label: "Closed session" });
    recovery.groups.find((group) => group.id === quota.groupId).tabOrder.push("chat:history");
    await page.evaluate(([key, data]) => localStorage.setItem(key, JSON.stringify(data)), [pendingKey, recovery]);
    await page.reload();
    await chat("history").waitFor();
    assert.equal(await page.evaluate((key) => localStorage.getItem(key), pendingKey), null);
    assert.ok((await readMain()).tabs.some((tab) => tab.entityId === "history"));
    await chat("notes").click();
    const timeline = page.locator("[data-native-chat-scroll]:not([data-parked] *, .chat-layer[inert] *):visible");
    await timeline.getByText(/^Message 0800/).waitFor();
    const earlierPage = page.waitForResponse((response) =>
      response.url().endsWith("/chat/page") && response.request().postDataJSON().id === "notes" &&
        response.request().postDataJSON().offset === 400,
    );
    const timelineBounds = await timeline.boundingBox();
    await page.mouse.move(timelineBounds.x + timelineBounds.width / 2, timelineBounds.y + timelineBounds.height / 2);
    await page.mouse.wheel(0, -180);
    await page.locator('[data-native-chat-jump-latest][data-shown="true"]').waitFor();
    await timeline.evaluate((el) => { el.scrollTop = Math.floor(el.scrollHeight * 0.52); });
    assert.ok((await earlierPage).ok());
    assert.ok((await timeline.locator("[data-native-chat-user-message]").count()) < 50);
    const firstPrompt = async () => timeline.evaluate(async (el) => {
      const area = el.getBoundingClientRect();
      let last, stable = 0;
      for (let i = 0; i < 80; i++) {
        await new Promise(requestAnimationFrame);
        const prompt = [...el.querySelectorAll("[data-native-chat-user-message]")].find((item) => {
          const box = item.getBoundingClientRect();
          return box.top >= area.top && box.bottom <= area.bottom;
        });
        if (!prompt?.innerText.startsWith("Message ")) continue;
        const top = prompt.getBoundingClientRect().top - area.top;
        const text = prompt.innerText.slice(0, 12);
        if (last && last.text === text && last.top === top) {
          if (++stable === 6) return last;
        } else stable = 0;
        last = { text, top };
      }
      throw Error("No stable prompt in the reading area");
    });
    const anchor = await firstPrompt();
    assert.match(anchor.text, /^Message 04/);
    const checkPosition = async () => {
      const next = await firstPrompt();
      assert.equal(next.text, anchor.text);
      assert.ok(Math.abs(next.top - anchor.top) <= 1, JSON.stringify({ anchor, next }));
    };
    await project("beacon").click();
    await chat("notes").waitFor({ state: "detached" });
    await checkPosition();
    await project("beacon").click();
    await chat("import").click();
    await page.waitForURL(/tab=chat(%3A|:)import/);
    await chat("notes").click();
    await page.waitForURL(/tab=chat(%3A|:)notes/);
    await checkPosition();
    await chat("search").click();
    await page.waitForURL(active);
    await turn.waitFor();
    await chat("notes").click();
    await page.waitForURL(/tab=chat(%3A|:)notes/);
    await checkPosition();
    await page.setViewportSize({ width: 1140, height: 812 });
    await firstPrompt();
    await page.setViewportSize({ width: 1360, height: 844 });
    await checkPosition();
    seed(`
      BEGIN;
      UPDATE threads SET status='waiting_approval' WHERE id='import';
      INSERT INTO turns(id,thread_id,turn_index,status,started_at) VALUES('turn-import','import',1,'running',datetime('now'));
      INSERT INTO items(id,thread_id,turn_id,seq_order,kind,status,payload_json)
      VALUES('permission','import','turn-import',1,'approval','in_progress','{"kind":"command","requestId":"check","summary":"Inspect changes"}');
      INSERT INTO approvals(id,thread_id,turn_id,item_id,kind,tool,summary,command,options_json,created_at)
      VALUES('check','import','turn-import','permission','command','Bash','Inspect changes','git status','[]',datetime('now'));
      INSERT INTO activity(id,workspace_id,thread_id,kind,title,body,created_at,tab_id)
      VALUES('approval:check','beacon-main','import','approval','Import requests','Inspect changes',datetime('now'),'chat:import');
      COMMIT;`);
    await page.reload();
    await chat("import").click();
    const approval = page.getByRole("region", { name: "Approval request" });
    await approval.waitFor();
    await scroll.evaluate((el) => { el.scrollTop = 7600; });
    await waitFrame();
    const sample = () => scroll.evaluate((el) => {
      const { left, top } = el.getBoundingClientRect();
      const row = document.elementFromPoint(left + 90, top + 90).closest("[data-row]");
      return { key: row.dataset.row, top: row.getBoundingClientRect().top };
    });
    const sidebarAnchor = await sample();
    for (const [tab, state] of [["Release notes", "hidden"], ["Import requests", "visible"]]) {
      await page.getByRole("tab", { name: tab, exact: true }).click();
      await approval.waitFor({ state });
      await waitFrame();
      const after = await sample();
      assert.equal(after.key, sidebarAnchor.key);
      assert.ok(Math.abs(after.top - sidebarAnchor.top) <= 1, JSON.stringify({ sidebarAnchor, after }));
    }
    assert.deepEqual(errors, []);
    console.log("PASS", engine.name(), "sessions, navigation, split, keyboard, filters, recovery and scroll", JSON.stringify(startup));
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke(process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
