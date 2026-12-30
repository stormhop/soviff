const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const engines = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-gitlab-card-", process.env, { fixture: "jira" });
  let browser;
  try {
    browser = await engines[process.env.REVIEW_BROWSER || "chromium"].launch();
    const page = await browser.newPage({
      viewport: { width: Number(process.env.REVIEW_WIDTH || 1440), height: 960 },
      locale: "en-US",
      reducedMotion: "reduce",
    });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const post = async (route, data = {}) => {
      const response = await page.request.post(preview.url + "/api/" + route, { data });
      assert.ok(response.ok(), await response.text());
      return response.json();
    };
    const shot = async name => {
      if (!process.env.REVIEW_SCREENSHOTS) return;
      await fs.mkdir(process.env.REVIEW_SCREENSHOTS, { recursive: true });
      await page.screenshot({ path: path.join(process.env.REVIEW_SCREENSHOTS, name + ".png") });
    };
    const host = "gitlab.example.test";
    const uri = "https://" + host + "/team/atlas";
    await post("settings/set", {
      patch: {
        uiLanguage: process.env.REVIEW_LANGUAGE || "en",
        ...(process.env.REVIEW_THEME && { themeMode: process.env.REVIEW_THEME }),
        onboarding: { done: true },
        spaces: [{ id: "team", name: "Team", accounts: { GitLab: "office" } }],
      },
    });
    await post("project/update", { id: "atlas", patch: { spaceId: "team" } });
    await page.addInitScript(() => localStorage.setItem("sidebar.space", JSON.stringify({ selected: "team", lastWorkspace: {} })));

    const sha = "1f2e3d4c" + "a".repeat(32);
    const names = { alex: { name: "Alex Rowan" }, sam: { name: "Sam Lee" }, kim: { name: "Kim Park" }, me: { name: "Robin Moss" } };
    const row = {
      projectId: "atlas", provider: "GitLab", kind: "MR", repo: "team/atlas", id: "!42", number: 42,
      title: "APP-20418: validate the state before saving", author: "alex", participants: names, assignees: ["alex"], reviewers: [],
      branch: "21.30.x/APP-20418", targetBranch: "21.30.x", state: "opened",
      labels: ["backend::all", "ai_review_complete"], labelColors: { "backend::all": "6699cc", ai_review_complete: "009966" },
      body: "Checks the state before saving the form.", url: uri + "/-/merge_requests/42", checks: "success", pipelineId: 700142, updated: new Date().toISOString(),
    };
    const card = {
      me: "me",
      reactions: [{ name: "thumbsup", users: ["Sam Lee"], mine: false }, { name: "tada", users: ["Kim Park"], mine: false }],
      members: { ...Object.fromEntries(Object.entries(names).map(([key, value]) => [key, { ...value }])), alex: { ...names.alex, canMerge: false } },
      participants: ["alex", "sam", "kim", "me"],
      issues: [{ id: "#7", title: "State is lost after refresh", url: uri + "/-/issues/7", state: "opened", closes: true }],
      estimate: 7200, spent: 5400,
      merge: {
        status: "not_approved", allowed: false, autoMerge: false,
        checks: [{ id: "not_approved", status: "failed" }, { id: "discussions_not_resolved", status: "failed" }, { id: "conflict", status: "success" }],
      },
      pipeline: {
        id: 700142, status: "success", sha, ref: "21.30.x/APP-20418", webUrl: uri + "/-/pipelines/700142",
        updatedAt: new Date(Date.now() - 21 * 3600e3).toISOString(),
        stages: [{ name: "build", status: "success", jobs: 1 }, { name: "test", status: "warning", jobs: 3 }, { name: "deploy", status: "success", jobs: 1 }],
        artifacts: [{ job: "compile", size: 3400000, url: uri + "/-/jobs/1/artifacts/download" }],
      },
      unavailable: [],
    };
    const writes = [];
    let approved = false;
    let failCard = false;
    const mock = (api, fn) => page.route("**/api/" + api, route => fn(route, route.request().postDataJSON()));
    await mock("integrations/accounts", route => route.fulfill({ json: { accounts: [{ id: "office", provider: "GitLab", host, login: "me" }] } }));
    await mock("hosted/source", route => route.fulfill({ json: "GitLab" }));
    await mock("hosted/inbox**", (route, body) => {
      const op = route.request().url().split("/api/hosted/inbox")[1];
      const json = value => route.fulfill({ json: value });
      if (!op) return json([row]);
      if (op === "/options") return json([]);
      if (op === "/users") return json({ host, users: [{ username: "kim", name: "Kim Park" }, { username: "sam", name: "Sam Lee" }] });
      if (op === "/commits") return json({ commits: [{ sha, author: "alex", message: "Add state validation", date: row.updated }], hasMore: false });
      if (op === "/diff") return json([{ path: "form.ts", patch: "@@ -1 +1 @@\n-save()\n+validateAndSave()" }]);
      if (op === "/card") return failCard ? route.fulfill({ status: 400, json: { error: "GitLab: 404 Not found" } }) : json(card);
      if (op === "/detail")
        return json({
          item: row, headRefName: row.branch, comments: [], approvals: approved ? 2 : 1, approvedBy: approved ? ["sam", "me"] : ["sam"],
          reviewers: row.reviewers, checks: [], approval: { allowed: true, approved, sha, reauthenticate: false, remaining: 1 },
        });
      writes.push({ op, ...body });
      if (op === "/reaction") {
        const item = card.reactions.find(value => value.name === body.id) ?? card.reactions[card.reactions.push({ name: body.id, users: [], mine: false }) - 1];
        item.mine = body.action === "add";
        item.users = item.mine ? [...item.users, "Robin Moss"] : item.users.filter(user => user !== "Robin Moss");
        card.reactions = card.reactions.filter(value => value.users.length);
        return json(card.reactions);
      }
      if (op === "/people") {
        row[body.action === "assignee" ? "assignees" : "reviewers"] = body.ids;
        return json(row);
      }
      if (op === "/approval") {
        approved = body.action === "approve";
        card.merge.checks[0].status = approved ? "success" : "failed";
        return json(true);
      }
      if (op === "/merge") {
        row.state = "merged";
        return json(true);
      }
      return json({ pipelines: [], hasMore: false, headSha: sha, sourceBranch: row.branch, fork: false, canRun: true });
    });
    await page.goto(preview.url + "/#screen=tasks&source=GitLab");
    await page.locator(".gl-table-title").first().click();
    const detail = page.locator(".gl-detail");
    const block = detail.locator(".gl-merge-block");
    await block.waitFor();
    await shot("card");
    await page.setViewportSize({ width: 1000, height: 960 });
    await page.waitForTimeout(100);
    await shot("card-narrow");
    if (!process.env.REVIEW_LANGUAGE) {
      const fields = await detail.locator(".gl-people-panel > section").evaluateAll(nodes => nodes.filter(node => node.offsetWidth).map(node => {
        const box = node.getBoundingClientRect();
        const value = node.querySelector(".gl-people, .gl-current-labels, .gl-participants, .gl-linked-issues, .tabular-nums") ?? node.lastElementChild;
        return { left: Math.round(box.left), offset: Math.round(value.getBoundingClientRect().left - box.left), spill: node.scrollWidth - node.clientWidth };
      }));
      assert.ok(new Set(fields.map(field => field.left)).size <= 2, JSON.stringify(fields));
      assert.ok(fields.every(field => field.offset === 104 && field.spill <= 0), JSON.stringify(fields));
      assert.equal(await detail.locator(".gl-people-panel > section", { hasText: "Milestone" }).isVisible(), false);
    }
    await page.setViewportSize({ width: Number(process.env.REVIEW_WIDTH || 1440), height: 960 });
    if (process.env.REVIEW_LANGUAGE) return;

    assert.match(await block.innerText(), /Merge blocked\s+Required approvals are missing\s+Open threads must be resolved\s+You cannot merge into 21\.30\.x/);
    assert.equal(await detail.locator('[data-people="assignee"] .gl-cannot-merge').count(), 1);
    assert.match(await detail.locator('[data-people="assignee"] .gl-person').getAttribute("aria-label"), /Cannot merge/);
    const pipeline = detail.locator(".gl-pipeline-card");
    assert.match(await pipeline.innerText(), /Pipeline #700142\s*passed\s+1f2e3d4c\s*21\.30\.x\/APP-20418\s*21h/);
    assert.deepEqual(await pipeline.locator("[data-stage]").evaluateAll(nodes => nodes.map(node => node.getAttribute("aria-label"))),
      ["build: Passed", "test: Passed with warnings", "deploy: Passed"]);
    await pipeline.getByRole("button", { name: "Download artifacts" }).click();
    await page.getByRole("menuitem", { name: /compile.*3\.2 MB/ }).waitFor();
    await page.keyboard.press("Escape");

    const reaction = name => detail.locator(`[data-reaction="${name}"]`);
    assert.equal(await reaction("thumbsup").innerText(), "👍\n1");
    assert.equal(await reaction("thumbsdown").innerText(), "👎\n0");
    await reaction("thumbsup").click();
    await page.waitForFunction(() => document.querySelector('[data-reaction="thumbsup"][aria-pressed="true"]')?.innerText.endsWith("2"));
    await reaction("thumbsup").click();
    await page.waitForFunction(() => document.querySelector('[data-reaction="thumbsup"][aria-pressed="false"]')?.innerText.endsWith("1"));
    await detail.getByRole("button", { name: "Add reaction" }).click();
    await page.getByRole("button", { name: ":rocket:" }).click();
    await reaction("rocket").waitFor();
    assert.deepEqual(writes.map(({ op, action, id }) => [op, action, id]), [
      ["/reaction", "add", "thumbsup"], ["/reaction", "remove", "thumbsup"], ["/reaction", "add", "rocket"],
    ]);
    assert.ok(writes.every(write => write.account.siteId === "office" && write.offset === 42));

    const reviewers = detail.locator('[data-people="reviewer"]');
    await reviewers.getByRole("button", { name: "Review it myself" }).click();
    await reviewers.getByText("Robin Moss").waitFor();
    await reviewers.getByRole("button", { name: "Edit reviewers" }).click();
    await page.getByRole("checkbox", { name: "Kim Park" }).click();
    await shot("edit-people");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await reviewers.getByText("Kim Park").waitFor();
    assert.deepEqual(writes.at(-1).ids, ["me", "kim"]);

    await detail.getByRole("button", { name: "Approve", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Approve", exact: true }).click();
    await page.waitForFunction(() => !document.querySelector(".gl-merge-block")?.innerText.includes("Required approvals"));
    const panel = detail.locator(".gl-people-panel");
    for (const text of ["State is lost after refresh", "Closes after merge", "Spent 1h 30m", "Estimate 2h"]) await panel.getByText(text).waitFor();
    assert.equal(await panel.locator(".gl-participants .gl-person").count(), 4);
    const merge = detail.getByRole("button", { name: "Merge", exact: true });
    assert.equal(await merge.count(), 0);
    await detail.locator(".review-tabs").getByText("Commits").click();
    await detail.locator(".review-commits").getByText("Add state validation").waitFor();
    await detail.locator(".review-tabs").getByText("Changes", { exact: true }).click();
    await detail.locator(".review-code-line[data-kind=add]").filter({ hasText: "validateAndSave" }).waitFor();
    await detail.locator(".review-tabs button").filter({ hasText: "Overview" }).click();
    card.merge = { status: "mergeable", allowed: true, checks: [], autoMerge: false };
    assert.equal(await detail.getByRole("button", { name: "Refresh review" }).count(), 0);
    await detail.getByRole("button", { name: "More actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Refresh", exact: true }).click();
    await merge.click();
    const dialog = page.getByRole("dialog");
    await dialog.getByText(/1f2e3d4c/).waitFor();
    assert.equal(writes.filter((write) => write.op === "/merge").length, 0);
    await dialog.getByRole("button", { name: "Confirm merge" }).click();
    await dialog.waitFor({ state: "hidden" });
    await detail.locator(".gl-review-heading").getByText("Merged").waitFor();
    assert.equal(writes.at(-1).op, "/merge");
    assert.equal(writes.at(-1).expectedSha, sha);
    assert.equal(writes.at(-1).targetBranch, row.targetBranch);

    failCard = true;
    await page.reload();
    await page.locator(".gl-table-title").first().click();
    await detail.locator("button.gl-summary-row").getByText("Pipeline #700142").waitFor();
    assert.equal(await detail.locator(".gl-merge-block, .gl-reactions").count(), 0);
    assert.deepEqual(errors, []);
    console.log("GitLab card smoke passed");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch(error => { console.error(error); process.exitCode = 1; });
