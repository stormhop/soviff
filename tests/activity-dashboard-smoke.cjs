const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium, webkit } = require(
  process.env.PLAYWRIGHT_MODULE || "playwright",
);
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-activity-");
  let browser,
    log = "";
  preview.process.stderr.on("data", (chunk) => (log += chunk));
  try {
    const repo = path.join(preview.dir, "field-notes");
    execFileSync("git", ["init", "-q", "-b", "main", repo]);
    execFileSync("git", ["-C", repo, "-c", "user.name=Board Test", "-c", "user.email=board@example.test", "commit", "-q", "--allow-empty", "-m", "Initial"]);
    const fake = path.join(preview.dir, "fakeagent");
    execFileSync("go", ["build", "-o", fake, "./cmd/fakeagent"], {
      cwd: "apps/desktop",
    });
    const scenario = path.join(preview.dir, "scenario.jsonl");
    await fs.writeFile(
      scenario,
      [
        {
          op: "approval",
          kind: "command",
          command: "git status",
          always_ask: true,
          reason: "Inspect local changes before preparing the release.",
        },
        { op: "question", text: "Include draft releases?" },
        { op: "subagent", text: "Check release metadata" },
        { op: "text_delta", text: "The release checklist is ready." },
      ]
        .map((s) => JSON.stringify(s))
        .join("\n") + "\n",
    );
    const post = async (route, data = {}) => {
      const r = await fetch(preview.url + "/api/" + route, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      const raw = await r.text();
      assert.equal(r.status, 200, raw);
      return JSON.parse(raw);
    };
    await post("agent/configure", {
      agent: {
        providers: [
          {
            id: "fake",
            name: "Test agent",
            kind: "fake",
            binary: fake,
            scenario,
            model: "test-model",
          },
        ],
      },
    });
    await post("settings/set", { patch: {
      onboarding: { done: true },
      dashboardShowIdle: false,
      workspaceBoardStatuses: [
        { id: "todo", label: "Todo", color: "neutral", icon: "circle" },
        { id: "in-progress", label: "In progress", color: "amber", icon: "progress" },
        { id: "in-review", label: "In review", color: "green", icon: "review" },
        { id: "completed", label: "Done", color: "sand", icon: "done" },
        { id: "ready-for-release", label: "Ready for release", color: "neutral", icon: "dot" },
      ],
      workspaceDirectory: path.join(preview.dir, "worktrees"),
    } });
    const project = await post("project/add", { path: repo }),
      [w] = await post("workspaces/list", { projectId: project.id });
    await post("workspace/update", {
      id: w.id,
      patch: {
        comment: "Prepare the next release",
      },
    });
    const thread = await post("chat/create", {
      workspaceId: w.id,
      title: "Review the release checklist",
      provider: "fake",
      settings: { mode: "ask" },
    });
    const idle = await post("chat/create", {
      workspaceId: w.id,
      title: "Idle agent",
      provider: "fake",
    });
    await post("thread/send", {
      repo,
      id: thread.id,
      provider: "fake",
      prompt: "Review the release checklist",
      settings: { mode: "ask" },
    });
    browser = await (
      process.env.ACTIVITY_BROWSER === "webkit" ? webkit : chromium
    ).launch({
      executablePath: process.env.BROWSER_EXECUTABLE || undefined,
      ignoreDefaultArgs: ["--hide-scrollbars"],
    });
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });
    page.on("pageerror", (e) => console.error(e));
    page.setDefaultTimeout(12000);
    await page.goto(preview.url + "/#screen=activity");
    const button = (name) => page.getByRole("button", { name, exact: true });
    await page.locator(".activity-row").getByRole("button", { name: "Allow", exact: true }).waitFor();
    assert.match(log, /desktop notification approval/);
    const shot = async (name) => {
      if (!process.env.STAGE12_SHOTS) return;
      await fs.mkdir(process.env.STAGE12_SHOTS, { recursive: true });
      for (const [width,height] of [[1440,900],[1180,800]]) {
      await page.setViewportSize({width,height});
      for (const theme of ["dark", "light"]) {
        await page.emulateMedia({ colorScheme: theme });
        await page.waitForFunction(
          (t) =>
            document.documentElement.classList.contains("dark") ===
            (t === "dark"),
          theme,
        );
        await page.evaluate(async () => {
          await Promise.all(
            document
              .getAnimations()
              .filter((a) => a.effect?.getTiming().iterations !== Infinity)
              .map((a) => a.finished.catch(() => {})),
          );
          await new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          );
        });
        await page.screenshot({
          path: path.join(
            process.env.STAGE12_SHOTS,
            name + "-" + theme + (width===1440?"":"-1180") + ".png",
          ),
          animations: "disabled",
        });
      }
      }
    };
    await shot("activity");
    await page.locator(".activity-title").filter({hasText: "Review the release checklist"}).click();
    await page.getByRole("heading", { name: /Review the release checklist/ }).waitFor();
    await page.getByLabel("Select Review the release checklist").check();
    await button("Mark as read").click();
    await page.getByText("You’re all caught up").waitFor();
    await page.getByLabel("Show read activity").check();
    await page.getByLabel("Select Review the release checklist").check();
    await button("Mark as unread").click();
    await page.getByRole("button", { name: /Agent Dashboard, .*needs you/ }).click();
    await page
      .locator(".agent-lane")
      .filter({ has: page.getByRole("heading", { name: /Needs You/ }) })
      .getByRole("button", { name: "Allow" })
      .waitFor();
    await page.getByText("1 total", { exact: true }).waitFor();
    await shot("dashboard");
    const popupPromise = page.waitForEvent("popup");
    await button("Pop out").click();
    const popup = await popupPromise;
    await popup.getByRole("button", { name: "Allow", exact: true }).waitFor();
    await popup.getByLabel("Show idle agents").check();
    await page.locator('.agent-lane[data-state="Idle"]').waitFor();
    await page.getByText("2 total", { exact: true }).waitFor();
    await popup.locator('.agent-lane[data-state="Idle"] .agent-title').filter({ hasText: "Idle agent" }).waitFor();
    await popup.close();
    await page.bringToFront();
    const inlinePermission = page.locator(".ws-permission");
    await inlinePermission.getByRole("button", { name: "Allow", exact: true }).click();
    await inlinePermission.waitFor({ state: "hidden" });
    const needsYou = page.locator('.agent-lane[data-state="Needs You"]');
    await needsYou.getByRole("button", { name: /Include draft releases/ }).click();
    const question = page.getByRole("region", { name: "Agent question" });
    await question.getByRole("button", { name: /^2\s*No$/ }).waitFor();
    await question.getByLabel("Your answer").waitFor();
    const yes = question.getByRole("button", { name: /^1\s*Yes$/ });
    await yes.click();
    await question.getByRole("button", { name: /Yes$/, pressed: true }).waitFor();
    await question.getByRole("button", { name: "Submit" }).click();
    await page.getByRole("group", { name: "Include draft releases?" }).getByText("Yes", { exact: true }).waitFor();
    await page.goto(preview.url + "/#screen=dashboard");
    await page
      .locator(".agent-lane[data-state=Done]")
      .getByText("The release checklist is ready.")
      .waitFor();
    assert.equal(await needsYou.locator("[data-row-id]").count(), 0);
    await page.getByText("Show 1 child agent").click();
    await page.getByText("reviewer · completed").waitFor();
    const activities = await post("activity/list");
    assert(activities.some((a) => a.kind === "approval" && a.resolvedAt));
    assert(activities.some((a) => a.kind === "completed"));
    const workspaceURL = preview.url + "/#screen=workspaces&ws=" + encodeURIComponent(w.id) + "&tab=chat%3A";
    await page.goto(workspaceURL + encodeURIComponent(idle.id));
    await page.getByRole("tab", { name: /Idle agent/ }).waitFor();
    await page.goto(workspaceURL + encodeURIComponent(thread.id));
    await page.getByText("The release checklist is ready.", { exact: true }).waitFor();
    const workspaceHash = new URL(page.url()).hash;
    const boardToggle = button("Workspace board");
    const board = page.getByRole("region", { name: "Workspace board", exact: true });
    const mainCard = board.locator(".workspace-board-card").filter({ has: button("Open main in field-notes") });
    const lane = (name) => board.locator(".workspace-board-lane").filter({ has: page.getByRole("heading", { name }) });
    await boardToggle.click();
    await board.getByRole("heading", { name: "Workspace board", exact: true }).waitFor();
    assert.equal(new URL(page.url()).hash, workspaceHash);
    assert.equal(await boardToggle.getAttribute("aria-pressed"), "true");
    const idleTab = page.getByRole("tab", { name: /Idle agent/ });
    await idleTab.click();
    await board.waitFor({ state: "hidden" });
    assert.equal(await idleTab.getAttribute("aria-selected"), "true");
    await page.getByRole("tab", { name: /Review the release checklist/ }).click();
    await boardToggle.click();
    const panels = page.getByRole("navigation", { name: "Workspace panels" });
    await panels.getByRole("button", { name: "Explorer", exact: true }).click();
    await board.waitFor({ state: "hidden" });
    await boardToggle.click();

    const projectIcon = mainCard.locator(".board-card-title span[aria-hidden=true]").filter({ hasText: "FN" });
    await projectIcon.waitFor();
    await mainCard.getByRole("button", { name: "2 agents" }).waitFor();
    await mainCard.getByRole("button", { name: "2 agents" }).click();
    await mainCard.locator(".board-agent-row").first().waitFor({ state: "hidden" });
    await mainCard.getByRole("button", { name: "2 agents" }).click();
    await mainCard.locator(".board-agent-row").filter({ hasText: "test-model" }).first().waitFor();
    await mainCard.locator(".board-agent-row").filter({ hasText: "Idle agent" }).click();
    await board.waitFor({ state: "hidden" });
    assert.equal(await idleTab.getAttribute("aria-selected"), "true");
    await page.getByRole("tab", { name: /Review the release checklist/ }).click();
    await boardToggle.click();
    await shot("workspace-board");
    await lane(/^In progress/).locator(".workspace-board-card").waitFor();

    const search = board.getByRole("textbox", { name: "Search workspaces" });
    await search.fill("missing workspace");
    await mainCard.waitFor({ state: "hidden" });
    await search.press("Escape");
    await mainCard.locator(".board-card-state").getByRole("img", { name: "Done" }).waitFor();
    await button("Filter workspaces").click();
    const primaryFilter = page.getByRole("menuitemcheckbox", { name: "Default branch" });
    await primaryFilter.click();
    await mainCard.waitFor({ state: "hidden" });
    await button("Filter workspaces").click();
    await primaryFilter.click();
    await mainCard.waitFor();

    await page.setViewportSize({ width: 900, height: 800 });
    const viewport = board.getByRole("region", { name: "Workspace status columns" });
    assert.ok(await viewport.evaluate((el) => el.offsetHeight > el.clientHeight));
    await viewport.hover();
    await page.keyboard.down("Shift");
    await page.mouse.wheel(0, 360);
    await page.keyboard.up("Shift");
    await page.waitForFunction(() => document.querySelector(".board-viewport").scrollLeft > 0);
    await page.mouse.wheel(-500, 0);
    await page.waitForFunction(() => document.querySelector(".board-viewport").scrollLeft === 0);
    const resizer = board.getByRole("separator", { name: "Resize Todo column" });
    await resizer.press("ArrowRight");
    assert.equal(await resizer.getAttribute("aria-valuenow"), "324");

    await page.setViewportSize({ width: 1760, height: 900 });
    const target = lane(/^Done/);
    await mainCard.dragTo(target, { sourcePosition: { x: 4, y: 4 } });
    await target.locator(".workspace-board-card").waitFor();
    await mainCard.dragTo(board.locator("[data-workspace-pin-drop-target]"), { sourcePosition: { x: 4, y: 4 } });
    await mainCard.getByLabel("Pinned").waitFor();
    const savedWorkspace = (await post("workspaces/list")).find((workspace) => workspace.id === w.id);
    assert.equal(savedWorkspace.workspaceStatus, "completed");
    assert.equal(savedWorkspace.isPinned, true);

    await button("Workspace board settings").click();
    await page.getByRole("textbox", { name: "New status name" }).fill("QA");
    await button("Add status").click();
    await page.getByRole("textbox", { name: "Rename QA" }).waitFor();
    await page.getByRole("textbox", { name: "Rename QA" }).fill("QA verified");
    await page.getByRole("textbox", { name: "Rename QA" }).press("Enter");
    const savedStatuses = page.waitForResponse((response) =>
      response.url().endsWith("/api/settings/set") && response.request().postDataJSON().patch.workspaceBoardStatuses?.some((status) => status.label === "QA verified"));
    await button("Move QA verified left").click();
    await savedStatuses;
    await page.getByRole("combobox", { name: "QA verified color" }).click();
    await page.getByRole("option", { name: "Blue", exact: true }).click();
    await page.getByRole("combobox", { name: "QA verified icon" }).click();
    await page.getByRole("option", { name: "Check", exact: true }).click();
    assert.ok((await post("settings/get")).workspaceBoardStatuses.some((status) => status.label === "QA verified"));
    await page.keyboard.press("Escape");
    await lane(/^QA verified/).waitFor();
    await button("Close workspace board").click();
    await board.waitFor({ state: "hidden" });
    assert.equal(new URL(page.url()).hash, workspaceHash);

    await page.goto(preview.url + "/#screen=workspace-board");
    await target.locator(".workspace-board-card").waitFor();
    await lane(/^Ready for release/).waitFor();
    assert.equal(await resizer.getAttribute("aria-valuenow"), "324");
    await button("Create workspace in QA verified").click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Workspace source").fill("Board QA fixture");
    await dialog.getByLabel("Agent", { exact: true }).click();
    await page.getByRole("option", { name: "No agent" }).click();
    await dialog.getByRole("button", { name: "Create workspace", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
    const boardStatus = (await post("settings/get")).workspaceBoardStatuses.find((status) => status.label === "QA verified");
    assert.equal(boardStatus.color, "blue");
    assert.equal(boardStatus.icon, "done");
    const created = (await post("workspaces/list")).find((workspace) => workspace.displayName === "Board QA fixture");
    assert.equal(created?.workspaceStatus, boardStatus.id);
    await post("workspace/update", { id: w.id, patch: { manualOrder: 0 } });
    await post("workspace/update", { id: created.id, patch: { workspaceStatus: "completed", manualOrder: 10 } });
    await page.goto(preview.url + "/#screen=workspace-board");
    await button("Filter workspaces").click();
    await page.getByRole("menuitemradio", { name: "Manual order" }).click();
    const createdCard = target.locator(".workspace-board-card").filter({ has: button("Open Board QA fixture in field-notes") });
    await createdCard.dragTo(mainCard, { sourcePosition: { x: 4, y: 4 }, targetPosition: { x: 4, y: 4 } });
    await page.waitForFunction((id) =>
      document.querySelector('[data-state=Done] .workspace-board-card')?.dataset.rowId === id, created.id);
    await page.goto(preview.url + "/#screen=settings&sec=notifications");
    await shot("notifications");
    await button("Send test notification").click();
    await page.getByText("Test notification sent").waitFor();
    assert.match(log, /desktop notification  test/);
    execFileSync("sqlite3", [path.join(preview.state, "soviff.db")], {
      input: `
    WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<160)
    INSERT INTO activity(id,workspace_id,kind,title,body,created_at)
    SELECT 'virtual-'||i,'${w.id}','completed','Activity '||i,'Completed',printf('2026-01-01T00:%02d:%02dZ',i/60,i%60) FROM n;`,
    });
    await page.goto(preview.url + "/#screen=activity");
    await post("activity/change", {action:"unread",ids:["virtual-1"]});
    await page.getByText("Activity 160", { exact: true }).waitFor();
    assert((await page.locator(".activity-row").count()) < 60);
    await page.locator(".activity-scroll").evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await page.getByText("Activity 1", { exact: true }).waitFor();
    console.log(
      "Activity, dashboard, board tab switching, workspace moves, pin, status settings and creation passed",
    );
  } finally {
    await browser?.close();
    await preview.close();
  }
}
smoke().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
