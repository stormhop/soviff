const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium, webkit } = require(
  process.env.PLAYWRIGHT_MODULE || "playwright",
);
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke() {
  const preview = await startTempPreview("hunklo-activity-");
  let browser,
    log = "";
  preview.process.stderr.on("data", (chunk) => (log += chunk));
  try {
    const repo = path.join(preview.dir, "field-notes");
    execFileSync("git", ["init", "-q", repo]);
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
    const project = await post("project/add", { path: repo }),
      [w] = await post("workspaces/list", { projectId: project.id });
    await post("workspace/update", {
      id: w.id,
      patch: {
        comment: "Prepare the next release",
        workspaceStatus: "in-progress",
      },
    });
    const thread = await post("chat/create", {
      workspaceId: w.id,
      title: "Review the release checklist",
      provider: "fake",
      settings: { mode: "ask" },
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
    ).launch({ executablePath: process.env.BROWSER_EXECUTABLE || undefined });
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });
    page.on("pageerror", (e) => console.error(e));
    page.setDefaultTimeout(12000);
    await page.goto(preview.url + "/#screen=activity");
    const button = (name) => page.getByRole("button", { name, exact: true });
    await button("Allow").waitFor();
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
    await button("More").click();
    await page.getByRole("menuitem", { name: "Agent dashboard" }).click();
    await page
      .locator(".agent-lane")
      .filter({ has: page.getByRole("heading", { name: /Needs You/ }) })
      .getByRole("button", { name: "Allow" })
      .waitFor();
    await shot("dashboard");
    const popupPromise = page.waitForEvent("popup");
    await button("Pop out").click();
    const popup = await popupPromise;
    await popup.getByRole("button", { name: "Allow", exact: true }).waitFor();
    await popup.getByLabel("Show idle agents").check();
    await page.locator('.agent-lane[data-state="Idle"]').waitFor();
    await popup.close();
    await page.bringToFront();
    await button("Allow").click();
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
    await page.goto(preview.url + "/#screen=workspace-board");
    const move = page.getByLabel("Move " + w.displayName);
    await move.click();
    await page.getByRole("option", { name: "In review", exact: true }).click();
    await page
      .locator(".agent-lane")
      .filter({ has: page.getByRole("heading", { name: /In review/ }) })
      .getByLabel("Move " + w.displayName)
      .waitFor();
    assert.equal(
      (await post("workspaces/list"))[0].workspaceStatus,
      "in-review",
    );
    await shot("workspace-board");
    const target = page
      .locator(".agent-lane")
      .filter({ has: page.getByRole("heading", { name: /Completed/ }) });
    await target.scrollIntoViewIfNeeded();
    await page.locator(".agent-card[draggable=true]").dragTo(target, { sourcePosition: { x: 4, y: 4 } });
    await target.getByLabel("Move " + w.displayName).waitFor();
    await page.goto(preview.url + "/#screen=settings&sec=notifications");
    await shot("notifications");
    await button("Send test notification").click();
    await page.getByText("Test notification sent").waitFor();
    assert.match(log, /desktop notification  test/);
    execFileSync("sqlite3", [path.join(preview.state, "hunklo.db")], {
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
      "Activity, approval delivery, Dashboard Allow, completion and workspace move passed",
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
