const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { pickFilter, switchSpace } = require("./lib/task-navigation.cjs");

const host = "gitlab.example.test";
const me = { username: "alex", name: "Alex Martin" };
const colleague = { username: "lobanov.dev", name: "Иван Лобанов", avatarUrl: "/uploads/user/avatar/18/photo.png" };
const friend = { username: "irina", name: "Ирина Ким" };
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

async function smoke() {
  const preview = await startTempPreview("soviff-mr-people-", process.env, { fixture: "jira" });
  const engine = process.env.WEBKIT ? webkit : chromium;
  const browser = await engine.launch();
  const page = await browser.newPage({ viewport: { width: 1250, height: 780 }, locale: "en-US" });
  const errors = [],
    queries = [],
    queues = [],
    photos = [];
  const btn = (name) => page.getByRole("button", { name, exact: true });
  const el = (s) => page.locator(s);
  const option = (login) => page.getByRole("option").filter({ hasText: "@" + login });
  const shot = async (label) => {
    if (!process.env.SHOTS) return;
    await fs.mkdir(process.env.SHOTS, { recursive: true });
    await page.screenshot({ path: path.resolve(process.env.SHOTS, engine.name() + "-people-" + label + ".png") });
  };
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  const post = async (route, data) => {
    const response = await page.request.post(preview.url + "/api/" + route, { data });
    assert.ok(response.ok(), await response.text());
  };
  try {
    page.setDefaultTimeout(7500);
    page.on("pageerror", (err) => errors.push(err.message));
    await post("settings/set", {
      patch: {
        uiLanguage: "en",
        themeMode: "dark",
        darkTheme: "github-dimmed",
        spaces: [{ id: "team", name: "Team", accounts: { GitLab: "office" } }, { id: "solo", name: "Solo", accounts: { GitLab: "personal" } }],
      },
    });
    for (const id of ["atlas", "beacon", "harbor"])
      await post("project/update", { id, patch: { spaceId: id === "atlas" ? "team" : "solo" } });
    await page.addInitScript(() =>
      localStorage.setItem("sidebar.space", JSON.stringify({ selected: "team", lastWorkspace: {} })),
    );
    await page.route("**/api/integrations/accounts", (r) =>
      r.fulfill({
        json: {
          accounts: ["office", "personal"].map((id) => ({ id, provider: "GitLab", login: id, host })),
        },
      }),
    );
    await page.route("**/api/hosted/source", (r) => r.fulfill({ json: "GitLab" }));
    await page.route("**/api/gitlab/image?**", (r) => {
      photos.push(Object.fromEntries(new URL(r.request().url()).searchParams));
      return r.fulfill({ contentType: "image/png", body: png });
    });
    await page.route("**/api/hosted/inbox", (r) => {
      const req = r.request().postDataJSON();
      queues.push(req);
      const f = req.mergeRequestFilter;
      const person = f.assignee || f.author || f.reviewer;
      const title = person ? "Result for " + person : "My work";
      const task = {
        id: "!18",
        number: 18,
        repo: "team/atlas",
        projectId: "atlas",
        kind: "MR",
        provider: "GitLab",
        url: "https://" + host + "/team/atlas/-/merge_requests/18",
        author: "alex",
        assignees: ["alex"],
        reviewers: ["alex"],
        title,
        state: "opened",
        updated: new Date().toISOString(),
      };
      return r.fulfill({ json: (person && req.action !== "all") || req.account.siteId === "personal" ? [] : [task] });
    });
    await page.route("**/api/hosted/inbox/users", async (r) => {
      const req = r.request().postDataJSON();
      queries.push(req);
      const found = (users) => r.fulfill({ json: { host, users } });
      if (req.account.siteId === "personal")
        return found(req.query ? [{ username: "other", name: "Other account" }] : []);
      if (req.query === "delay") {
        await held;
        return found([{ username: "delayed", name: "Delayed response" }]).catch(() => {});
      }
      if (req.query === "denied") return r.fulfill({ status: 403, json: { error: "Forbidden" } });
      if (req.query === "missing") return found([]);
      if (!req.query) return found([me, friend]);
      return found(
        [colleague, friend].filter((person) => (person.username + person.name).toLowerCase().includes(req.query)),
      );
    });
    await page.goto(preview.url + "/#screen=tasks&source=GitLab");
    await el(".gl-table-title").filter({ hasText: "My work" }).waitFor();
    assert.equal(queues[0].action, "assigned");
    assert.equal(queries.length, 0);
    const assignee = await pickFilter(page, "Assignee");
    await option("irina").waitFor();
    assert.equal(await option("alex").count(), 1);
    await assignee.fill("@");
    await assignee.pressSequentially("loba", { delay: 15 });
    await option(colleague.username).waitFor();
    assert.deepEqual(
      queries.map((x) => x.query),
      ["", "loba"],
    );
    assert.ok(
      queries.every(
        (x) =>
          x.account.siteId === "office" && x.spaceId === "team" && x.projectId === "atlas" && x.provider === "GitLab",
      ),
    );
    await option(colleague.username)
      .locator("img")
      .evaluate((n) => n.decode());
    assert.ok(
      photos.some(
        (x) => x.siteId === "office" && x.spaceId === "team" && x.host === host && x.path === colleague.avatarUrl,
      ),
    );
    await shot("lookup");
    await assignee.press("ArrowDown");
    await assignee.press("Enter");
    await el(".gl-token").getByText(colleague.name).waitFor();
    await el(".gl-table-title").filter({ hasText: "Result for lobanov.dev" }).waitFor();
    assert.equal(queues.at(-1).action, "all");
    assert.equal(queues.at(-1).mergeRequestFilter.assignee, colleague.username);
    await btn("Clear search and filters").click();
    const author = await pickFilter(page, "Author");
    await author.fill("Лоба");
    await option(colleague.username).click();
    await el(".gl-table-title").filter({ hasText: "Result for " + colleague.username }).waitFor();
    await author.press("Backspace");
    assert.equal(await el(".gl-token").count(), 0);
    await pickFilter(page, "Author");
    const loading = page.waitForRequest(
      (r) => r.url().endsWith("/hosted/inbox/users") && r.postDataJSON().query === "delay",
    );
    await author.fill("delay");
    await loading;
    await page.getByRole("status").getByText("Searching…").waitFor();
    await author.fill("iri");
    await option("irina").waitFor();
    release();
    await author.press("Enter");
    await el(".gl-table-title").filter({ hasText: "Result for irina" }).waitFor();
    assert.equal(queues.at(-1).mergeRequestFilter.author, "irina");
    await btn("Clear search and filters").click();
    const reviewer = await pickFilter(page, "Reviewer");
    await reviewer.fill("missing");
    await page.getByText("Press Enter to use “missing”", { exact: true }).waitFor();
    await reviewer.fill("denied");
    await page.getByText("User search unavailable. Enter the full username.", { exact: true }).waitFor();
    await reviewer.press("Enter");
    await el(".gl-table-title").filter({ hasText: "Result for denied" }).waitFor();
    assert.equal(queues.at(-1).mergeRequestFilter.reviewer, "denied");
    await switchSpace(page, /^Solo/);
    await el("[data-task-empty]").waitFor();
    await (await pickFilter(page, "Reviewer")).fill("@loba");
    await option("other").waitFor();
    assert.equal(await option(colleague.username).count(), 0);
    assert.equal(queries.at(-1).account.siteId, "personal");
    assert.ok(!queries.at(-1).projectId && queries.at(-1).spaceId === "solo");
    assert.deepEqual(errors, []);
    console.log(
      "GitLab people search from a personal and an empty queue, keyboard, mouse, host, project, account, fallback and query changes passed",
    );
  } catch (e) {
    await shot("failure");
    throw e;
  } finally {
    release();
    await browser.close();
    await preview.close();
  }
}
smoke().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
