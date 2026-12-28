const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs/promises");
const { execFileSync } = require("node:child_process");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { connectSpaces } = require("./lib/task-navigation.cjs");
const host = "gitlab.example.test";

async function run() {
  const env = { ...process.env, GIT_ALLOW_PROTOCOL: "file", GIT_TERMINAL_PROMPT: "0", GITLAB_HOST: host };
  const preview = await startTempPreview("soviff-mr-worktree-", env, { fixture: "jira" });
  const engine = process.env.WEBKIT ? webkit : chromium;
  const b = await engine.launch();
  const page = await b.newPage({ locale: "en-US", viewport: { width: 1280, height: 755 } });
  const q = (s) => page.locator(s);
  const btn = (name, root = page) => root.getByRole("button", { name, exact: true });
  const shot = async (n) => {
    if (!process.env.SHOTS) return;
    await fs.mkdir(process.env.SHOTS, { recursive: true });
    await page.screenshot({
      path: path.resolve(process.env.SHOTS, engine.name() + "-worktree-" + n + ".png"),
      animations: "disabled",
    });
  };
  const post = async (name, data = {}) => {
    const res = await page.request.post(preview.url + "/api/" + name, { data });
    assert.ok(res.ok(), await res.text());
    return res.json();
  };
  const issues = [],
    created = [],
    diffs = [],
    sends = [];
  try {
    page.setDefaultTimeout(9000);
    page.on("pageerror", (e) => issues.push(e.message));
    const project = (await post("projects/list")).find((p) => p.id === "atlas");
    const fixturePath = await fs.realpath(project.path);
    assert.ok(fixturePath.startsWith((await fs.realpath(preview.state)) + path.sep + "demo-"));
    const git = (...args) => execFileSync("git", ["-C", project.path, ...args], { env, encoding: "utf8" }).trim();
    git("remote", "set-url", "origin", "https://" + host + "/team/atlas.git");
    const branch = "review/APP-923";
    const temp = path.join(preview.dir, "test-worktree");
    git("worktree", "add", "-q", "-b", branch, temp, "main");
    await fs.writeFile(path.join(temp, "label-view.ts"), "export const review = true;\n");
    git("-C", temp, "add", "label-view.ts");
    git(
      "-C",
      temp,
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.test",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "-qm",
      "Review fixture",
    );
    const sha = git("-C", temp, "rev-parse", "HEAD");
    git("worktree", "remove", temp);
    await post("settings/set", {
      patch: { uiLanguage: "en", themeMode: "dark", darkTheme: "github-dimmed", newWorkspaceAgent: "fake" },
    });
    page.on("request", (r) => {
      if (r.url().endsWith("/api/workspace/create")) created.push(r.postDataJSON());
      if (r.url().endsWith("/api/diff/files")) diffs.push(r.postDataJSON());
      if (r.url().endsWith("/api/thread/send") || r.url().endsWith("/api/chat/create")) sends.push(r.url());
    });
    await connectSpaces(preview.url, { Jira: "server:demo", GitLab: "work" });
    await page.route("**/api/integrations/accounts", (r) =>
      r.fulfill({
        json: { accounts: [{ id: "work", login: "alice", provider: "GitLab", host }] },
      }),
    );
    await page.route("**/api/hosted/source", (r) => r.fulfill({ json: "GitLab" }));
    let row;
    await page.route("**/api/hosted/inbox**", (r) => {
      const op = r.request().url().split("/api/hosted/inbox")[1];
      if (!op) return r.fulfill({ json: [row] });
      if (op === "/detail")
        return r.fulfill({
          json: { item: row, headRefName: row.branch, comments: [], approvals: 0, reviewers: [], checks: [] },
        });
      return r.fulfill({ status: 404 });
    });
    async function review(number, source, projectId = "atlas", repo = "team/atlas", fork = false) {
      row = {
        number,
        provider: "GitLab",
        repo,
        id: "!" + number,
        projectId,
        kind: "MR",
        title: "APP-923 · Update label view",
        branch: source,
        targetBranch: "main",
        state: "opened",
        url: "https://" + host + "/" + repo + "/-/merge_requests/" + number,
        body: "Review notes",
        author: "alex",
        headSha: number === 806 ? "b".repeat(40) : sha,
        fork,
        updated: new Date().toISOString(),
      };
      await page.goto(preview.url + "/?mr=" + number + "#screen=tasks&source=GitLab");
      await q(".gl-table-title").first().click();
      await q(".gl-new-comment").waitFor();
    }
    const modal = page.getByRole("dialog").last();
    const source = () => ({
      projectId: row.projectId, name: row.url, runSetup:"skip",
      source:{kind:"gitlab-mr",value:row.url},expectedSha:row.headSha,
      branchName:row.fork?"mr/"+row.number:row.branch
    });
    const checkChat=async () => {
      const header=q(".gl-review-actions");
      assert.equal(await header.getByRole("button",{name:/workspace|Add project/i}).count(),0);
      await btn("Chat",header).click();
      await modal.getByLabel("Agent context").waitFor();
      assert.equal(await modal.getByRole("button",{name:/New workspace|Create workspace/}).count(),0);
      assert.equal(await modal.getByLabel("Agent context").inputValue(),"Review notes");
      await shot("chat-"+row.number);
    };
    await review(801,"pagination");
    await checkChat();
    await modal.getByText("pagination", {exact:true}).first().waitFor();
    await page.keyboard.press("Escape");
    assert.equal(created.length,0);
    await review(802,branch,"","other/unknown");
    await checkChat();
    await modal.getByText("Without a project", { exact: true }).waitFor();
    assert.ok(await btn("Open as draft", modal).isEnabled());
    assert.equal(await btn("Open beside", modal).count(), 0);
    await modal.getByRole("button",{name:/Repository/}).click();
    await page.getByRole("option",{name:"Without a project",exact:true}).click();
    await btn("Open as draft",modal).click();
    await page.waitForURL(/screen=projectless/);
    await q('[data-native-chat-prompt-editor]').filter({hasText:"Review this merge request"}).waitFor();
    await q(".chat-start").getByRole("button",{name:/Remove attachment/}).waitFor();
    assert.equal(created.length,0);
    await review(803,"same-name","atlas","other/wrong");
    await assert.rejects(post("workspace/create/preview",source()),/does not match/);
    await review(804,"main","atlas","team/atlas",true);
    assert.equal((await post("workspace/create/preview",source())).branch,"mr/804");
    await review(806,"feature/from-gitlab");
    assert.ok((await post("workspace/create/preview",source())).needsFetch);
    await review(805,branch);
    const plan=await post("workspace/create/preview",source());
    assert.equal(plan.branch,branch);
    assert.ok(plan.existing);
    await page.setViewportSize({width:910,height:520});
    await checkChat();
    const rect=await btn("Open as draft",modal).boundingBox();
    assert.ok(rect&&rect.y+rect.height<=520);
    await page.keyboard.press("Escape");
    assert.equal(created.length,0);
    const workspace=await post("workspace/create",source());
    await page.waitForFunction(async id=>(await (await fetch("/api/workspaces/list",{
      method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({projectId:"atlas"})
    })).json()).some(item=>item.id===id&&item.setupState==="ready"),workspace.id);
    assert.equal(git("-C",workspace.path,"rev-parse","HEAD"),sha);
    assert.equal(git("-C",workspace.path,"branch","--show-current"),branch);
    assert.equal(workspace.linkedItems[0].url,row.url);
    assert.equal((await post("workspace/create/preview",source())).workspaceId,workspace.id);
    assert.deepEqual(sends,[]);
    assert.deepEqual(issues,[]);
    console.log("Chat without workspace controls, projectless review draft, origin checks, fork preview and explicit linked worktree passed");
  } catch (e) {
    await shot("failure");
    console.log(
      "errors",
      issues,
      "actions",
      created.length,
      "diffs",
      diffs.slice(-4),
      "sends",
      sends,
      (await q("body").innerText()).slice(-614),
    );
    throw e;
  } finally {
    await b.close();
    await preview.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
