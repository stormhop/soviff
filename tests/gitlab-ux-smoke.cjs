const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { connectSpaces, pickFilter } = require("./lib/task-navigation.cjs");

const host = "gitlab.example.test";
const mr = "https://" + host + "/team/atlas/-/merge_requests/14";
const upload = "/uploads/648d97c6eef5fc5df8d1004565b3ee5a/screen.png";
const avatar = "/uploads/-/system/user/avatar/123/Alice%20Smith.png";
const gravatar = "https://secure.gravatar.com/avatar/123?d=identicon";
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

async function smoke() {
  const preview = await startTempPreview("soviff-mr-ux-", process.env, { fixture: "jira" });
  const engine = process.env.WEBKIT ? webkit : chromium;
  const browser = await engine.launch(engine === chromium ? { ignoreDefaultArgs: ["--hide-scrollbars"] } : {});
  const page = await browser.newPage({
    viewport: { width: 1280, height: 760 },
    locale: "en-US",
    reducedMotion: "no-preference",
  });
  const errors = [],
    images = [];
  page.on("pageerror", (err) => errors.push(err.message));
  page.setDefaultTimeout(8500);
  const el = (s) => page.locator(s);
  const btn = (label) => page.getByRole("button", { name: label, exact: true });
  const shot = async (label) => {
    if (!process.env.SHOTS) return;
    await fs.mkdir(process.env.SHOTS, { recursive: true });
    await page.screenshot({ path: path.resolve(process.env.SHOTS, engine.name() + "-" + label + ".png") });
  };
  const rects = (selector) =>
    el(selector).evaluateAll((nodes) =>
      nodes.map((n) => {
        const rect = n.getBoundingClientRect();
        return [rect.left, rect.top, rect.width, rect.height].map(Math.round);
      }),
    );
  function hold(api) {
    let release;
    const wait = new Promise((resolve) => {
      release = resolve;
    });
    const installed = page.route(
      "**/api/hosted/" + api,
      async (route) => {
        await wait;
        return route.fallback();
      },
      { times: 1 },
    );
    return installed.then(() => release);
  }
  async function stableScroll(selector) {
    const styles = await el(selector)
      .first()
      .evaluate((n) => {
        const s = getComputedStyle(n);
        return [s.overscrollBehaviorX, s.overscrollBehaviorY, s.scrollbarGutter, s.isolation];
      });
    assert.deepEqual(styles, ["none", "none", "stable", "isolate"], selector);
  }
  const task = {
    provider: "GitLab",
    id: "!14",
    number: 14,
    title: "Stable merge request",
    repo: "team/atlas",
    projectId: "atlas",
    url: mr,
    kind: "MR",
    state: "opened",
    author: "alice",
    reviewers: ["bob"],
    assignees: ["sam"],
    participants: {
      alice: { name: "Alice Smith", avatarUrl: "https://" + host + avatar },
      bob: { name: "Bob Jones", avatarUrl: gravatar },
      sam: { name: "Sam Rivera" },
    },
    branch: "pagination",
    targetBranch: "main",
    labels: ["api", "documentation", "ui"],
    updated: new Date().toISOString(),
    body: "![Patch in description](" + upload + ")",
    openThreads: 1,
    checks: "failed",
    pipelineId: 8,
  };
  try {
    await page.request.post(preview.url + "/api/settings/set", {
      data: { patch: { uiLanguage: "en", themeMode: "dark", darkTheme: "github-dimmed" } },
    });
    await page.route("https://" + host + "/**", (r) => {
      errors.push("unexpected direct request to GitLab");
      return r.abort();
    });
    await page.route("https://secure.gravatar.com/**", (r) => {
      errors.push("unexpected Gravatar request for a user with a Jira photo");
      return r.abort();
    });
    await connectSpaces(preview.url, { Jira: "server:demo", GitLab: "office" });
    const portrait = async (name) => {
      const params = new URLSearchParams({ site: "server:demo", url: "/secure/useravatar?ownerId=" + name });
      const response = await page.request.get(preview.url + "/api/jira/avatar?" + params);
      assert.equal(response.status(), 200);
      return response.body();
    };
    const gitlabPhoto = await portrait("alex");
    const jiraPhoto = await portrait("sam");
    await page.route("**/api/integrations/accounts", (r) =>
      r.fulfill({
        json: { accounts: [{ id: "office", host, provider: "GitLab", login: "alice" }] },
      }),
    );
    await page.route("**/api/hosted/source", (r) => r.fulfill({ json: "GitLab" }));
    await page.route("**/api/gitlab/image?**", (r) => {
      const params = Object.fromEntries(new URL(r.request().url()).searchParams);
      images.push(params);
      const jira = params.path === "" && params.user === "bob" && params.jiraSiteId === "server:demo";
      if (params.siteId !== "office" || params.host !== host || !params.spaceId || (!jira && ![avatar, upload].includes(params.path)))
        return r.fulfill({ status: 403 });
      return r.fulfill({ contentType: "image/png", body: jira ? jiraPhoto : params.path === avatar ? gitlabPhoto : png });
    });
    await page.route("**/api/hosted/inbox**", (r) => {
      const request = r.request().postDataJSON();
      const op = r.request().url().split("/api/hosted/")[1];
      if (op === "inbox/users") return r.fulfill({ json: {host, users: []} });
      if (op === "inbox") {
        const state = request.mergeRequestFilter.state;
        return r.fulfill({
          json:
            state === "merged"
              ? Array.from({ length: 180 }, (_, i) => ({
                  ...task,
                  state,
                  title:
                    "Merged " + i + (i % 4 === 0 ? " · A long merge request title with a second line".repeat(3) : ""),
                  id: "!" + (i + 1),
                  number: i + 1,
                  url: mr + "-" + i,
                }))
              : [task],
        });
      }
      if (op === "inbox/detail")
        return r.fulfill({
          json: {
            item: { ...task, participants: { alice: { name: "Alice Smith" } } },
            headRefName: task.branch,
            approvals: 0,
            comments: [
              {
                id: "discussion",
                path: "",
                context: "",
                text: "A comment",
                messages: [
                  { author: "alice", name: "Alice Smith", avatarUrl: avatar, body: "![Comment image](" + upload + ")" },
                  { author: "bob", name: "Bob Jones", avatarUrl: gravatar, body: "Looks good" },
                ],
              },
            ],
          },
        });
      if (op === "inbox/pipelines")
        return r.fulfill({
          json: {
            pipelines: [{ id: 8, status: "failed", sha: "a".repeat(40), ref: "pagination", canRetry: true }],
            hasMore: false,
            canRun: true,
            headSha: "a".repeat(40),
          },
        });
      if (op === "inbox/pipeline/jobs")
        return r.fulfill({
          json: {
            jobs: [
              { id: 44, stage: "test", name: "test:unit", status: "failed" },
              { id: 45, stage: "build", name: "bundle", status: "success" },
            ],
            hasMore: false,
          },
        });
      if (op === "inbox/pipeline/log")
        return r.fulfill({ json: { text: "line\n".repeat(2100) + "TEST LOG " + request.jobId } });
      return r.fulfill({ status: 500 });
    });
    await page.goto(preview.url + "/#screen=tasks&source=GitLab");
    await el(".gl-table-title").first().waitFor();
    await page.evaluate(() => document.fonts.ready);
    assert.deepEqual(await el("[data-task-source]").evaluateAll((ns) => ns.map((n) => n.dataset.taskSource)), [
      "jira",
      "gitlab",
    ]);
    assert.equal(await btn("Open in a separate window").count(), 0);
    await stableScroll(".gl-scroll");
    await page.waitForFunction(() => document.querySelector(".gl-table-row .gl-avatar img")?.naturalWidth > 0);
    const checkAvatar = async (container) => {
      const photo = el(container + ' .gl-avatar img[src*="user=bob"]');
      await photo.scrollIntoViewIfNeeded();
      await photo.evaluate((n) => n.decode());
      assert.equal(await photo.evaluate((n) => n.naturalWidth), 48);
      await page.waitForFunction((node) => getComputedStyle(node).opacity === "1", await photo.elementHandle());
    };
    await checkAvatar(".gl-table-row");
    assert.ok(images.some((i) => i.user === "alice" && i.path === avatar && i.jiraSiteId === "server:demo"));
    assert.ok(images.some((i) => i.user === "bob" && i.path === "" && !i.repo && i.jiraSiteId === "server:demo"));
    const tabs = '.gl-state-tabs [data-slot="toggle-group-item"]';
    const initial = await rects(tabs);
    const heading = el(".gl-titlebar h2");
    assert.ok(
      await heading.evaluate((n) => {
        const style = getComputedStyle(n);
        return style.whiteSpace === "nowrap" && n.offsetHeight <= Math.ceil(parseFloat(style.lineHeight));
      }),
      "The queue heading occupies a single line",
    );
    const columns = await rects(".gl-table-header [role=columnheader]");
    const contentWidth = (selector) =>
      el(selector)
        .first()
        .evaluate((n) => n.clientWidth);
    const queueWidth = await contentWidth(".gl-scroll");
    await shot("mr-list");
    const release = await hold("inbox");
    await el(tabs).nth(1).click();
    await el(".gl-body[data-stale]").waitFor();
    await el(".gl-browser").getByRole("progressbar").waitFor({ state: "attached" });
    assert.ok(await el(".gl-body .gl-table-title").count(), "the previous list stays in place while the next one loads");
    assert.deepEqual(await rects(tabs), initial);
    release();
    await el(".gl-table-title").nth(10).waitFor();
    assert.deepEqual(await rects(tabs), initial);
    await stableScroll(".gl-scroll");
    assert.equal(await contentWidth(".gl-scroll"), queueWidth);
    assert.deepEqual(await rects(".gl-table-header [role=columnheader]"), columns);
    const queue = el(".gl-scroll");
    await queue.evaluate((n) => {
      n.scrollTop = Math.floor(n.scrollHeight * 0.57);
    });
    await page.waitForFunction(() => Number(document.querySelector(".gl-table [data-index]")?.dataset.index) > 40);
    const current = await queue.evaluate(async (n) => {
      const frame = () => new Promise(requestAnimationFrame);
      await frame();
      await frame();
      await frame();
      const bounds = n.getBoundingClientRect();
      const row = Array.from(n.querySelectorAll(".gl-table-title")).find((node) => {
        const top = node.getBoundingClientRect().top;
        return top > bounds.top + 75 && top < bounds.bottom - 100;
      });
      return { id: row.closest("[data-mr]").dataset.mr, top: row.getBoundingClientRect().top };
    });
    const target = el('[data-mr="' + current.id + '"] .gl-table-title');
    await target.click();
    await btn("Back to reviews").waitFor();
    assert.equal(await el(".gl-table-title").count(), 0);
    await el('[data-task-source="jira"]').click();
    await el(".jira-page").waitFor();
    await el('[data-task-source="gitlab"]').click();
    await btn("Back to reviews").click();
    await page.waitForFunction((id) => document.activeElement?.closest("[data-mr]")?.dataset.mr === id, current.id);
    const restored = await target.evaluate(async (n) => {
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      return n.getBoundingClientRect().top;
    });
    assert.ok(Math.abs(current.top - restored) < 1, "Return to selected merge request");
    await el(tabs).nth(3).click();
    await el(".gl-table-title").filter({ hasText: "Stable merge request" }).waitFor();
    assert.deepEqual(await rects(tabs), initial);
    const author = await pickFilter(page, "Author");
    const suggestions = page.getByRole("listbox", { name: "Author", exact: true });
    await suggestions.waitFor();
    await suggestions
      .locator(".gl-avatar img")
      .first()
      .evaluate((n) => n.decode());
    await shot("suggestions");
    await author.fill("@ali");
    await author.press("ArrowDown");
    await author.press("Enter");
    await el(".gl-token").getByText("Alice Smith").waitFor();
    await suggestions.waitFor({ state: "hidden" });
    await author.press("Backspace");
    assert.equal(await el(".gl-token").count(), 0);
    await author.press("Escape");
    const labels = await pickFilter(page, "Label");
    await labels.fill("doc");
    await page.getByRole("option", { name: "documentation" }).click();
    await el(".gl-token").getByText("documentation").waitFor();
    await btn("Remove filter: Label").click();
    await labels.press("Escape");
    const releaseDetail = await hold("inbox/detail");
    await el(".gl-table-title").first().click();
    const inner = '.review-tabs [data-slot="toggle-group-item"]';
    await el(inner).first().waitFor();
    const detailBefore = await rects(inner);
    const detailWidth = await contentWidth(".review-scroll");
    releaseDetail();
    await el(".review-thread").waitFor();
    assert.deepEqual(await rects(inner), detailBefore);
    assert.equal(await contentWidth(".review-scroll"), detailWidth);
    await stableScroll(".review-scroll");
    await el(".gl-byline .gl-avatar img").evaluate((n) => n.decode());
    await checkAvatar(".review-message");
    for (const name of ["Patch in description", "Comment image"]) {
      const image = page.getByRole("img", { name, exact: true });
      await image.scrollIntoViewIfNeeded();
      await image.evaluate((n) => n.decode());
      assert.equal(await image.evaluate((n) => n.naturalWidth), 1);
    }
    await page.getByRole("img", { name: "Patch in description", exact: true }).click();
    await el("[data-image-viewer]").waitFor();
    await page.keyboard.press("Escape");
    await el("[data-image-viewer]").waitFor({ state: "detached" });
    await btn("Back to reviews").waitFor();
    assert.ok(images.some((i) => i.path === upload && i.repo === "team/atlas" && i.projectId === "atlas"));
    await shot("images");
    const releaseLog = await hold("inbox/pipeline/log");
    await el(inner).filter({ hasText: "Pipelines" }).click();
    await el(".gl-job-log .loading-cue").waitFor({ state: "attached" });
    assert.equal(await el(".gl-overview:visible").count(), 0);
    releaseLog();
    await el(".gl-job-log pre").waitFor();
    await stableScroll(".gl-job-log pre");
    await el(".gl-job-log pre").evaluate((n) => (n.scrollTop = 410));
    await el(inner).first().click();
    await el(inner).filter({ hasText: "Pipelines" }).click();
    await el(".gl-job-log pre").waitFor();
    assert.equal(await el(".gl-job-log pre").evaluate((n) => n.scrollTop), 410);
    await page.goto(preview.url + "/#screen=settings&sec=integrations");
    const writes = page.getByRole("switch", { name: "Agents can reply in reviews and create MRs", exact: true });
    await writes.waitFor();
    assert.equal(await writes.getAttribute("aria-checked"), "false");
    assert.equal(await page.getByRole("button", { name: "Connect GitHub", exact: true }).count(), 1);
    await page.keyboard.press("Escape");
    await el(".gl-job-log pre").waitFor();
    assert.equal(await el(".gl-job-log pre").evaluate((n) => n.scrollTop), 410);
    assert.deepEqual(errors, []);
    console.log(
      "Stable queue and review tabs, themed keyboard and mouse suggestions, avatar fallback, decoded images and log positions passed",
    );
  } catch (e) {
    await shot("failure");
    throw e;
  } finally {
    await browser.close();
    await preview.close();
  }
}
smoke().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
