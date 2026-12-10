const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { execFileSync, spawn } = require("node:child_process");
const playwright = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke() {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "hunklo-browser-home-"));
  let preview, browser, site;
  try {
    preview = await startTempPreview("hunklo-browser-", {
      ...process.env,
      HOME: home,
      CODEX_HOME: path.join(home, "codex"),
      CLAUDE_CONFIG_DIR: path.join(home, "claude"),
    });
    const repo = path.join(preview.dir, "Workbench");
    execFileSync("git", ["init", "-q", repo]);
    const style =
      "body{font:16px system-ui;color:#222d3b;background:#f8fafc;margin:0;padding:40px 32px}main{max-width:620px;margin:auto}h1{font-size:30px}a{color:#315d9b}article{padding:24px;border:1px solid #cdd7e3;border-radius:8px;background:white}p{line-height:1.55}";
    await fs.writeFile(
      path.join(repo, "index.html"),
      '<!doctype html><title>Workspace changes</title><link rel="stylesheet" href="/style.css"><main><h1>Workspace changes</h1><article><h2>Browser preview</h2><p>Review the changes to the workspace toolbar before merging.</p><a href="/detail.html">View changes</a></article></main>',
    );
    await fs.writeFile(
      path.join(repo, "detail.html"),
      '<!doctype html><title>Toolbar changes</title><link rel="stylesheet" href="/style.css"><main><h1>Toolbar changes</h1><article><h2 id="toolbar">Navigation controls</h2><p>Back and Forward follow the history of this tab.</p><a href="https://example.org/docs">Documentation</a></article></main>',
    );
    await fs.writeFile(path.join(repo, "style.css"), style);
    site = spawn(
      process.execPath,
      [
        "-e",
        `const fs=require("fs");const h=require("http").createServer((q,r)=>{const f=new URL(q.url,"http://localhost").pathname.slice(1)||"index.html";if(!["index.html","detail.html","style.css"].includes(f)){r.writeHead(404);r.end();return}r.setHeader("Content-Type",f.endsWith("css")?"text/css":"text/html");r.end(fs.readFileSync(f))});h.listen(0,"127.0.0.1",()=>console.log(h.address().port))`,
      ],
      { cwd: repo, stdio: ["ignore", "pipe", "inherit"] },
    );
    const port = Number(
      await new Promise((resolve) =>
        site.stdout.once("data", (v) => resolve(String(v).trim())),
      ),
    );
    browser = await playwright[process.env.REVIEW_BROWSER || "webkit"].launch();
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
    });
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    const post = async (route, data) => {
      const r = await page.request.post(preview.url + "/api/" + route, {
        data,
      });
      assert.equal(r.status(), 200, await r.text());
      return r.json();
    };
    const project = await post("project/add", { path: repo });
    const [ws] = await post("workspaces/list", { projectId: project.id });
    const chat = await post("chat/create", {
      workspaceId: ws.id,
      title: "Review toolbar",
    });
    const base = preview.url + "/#screen=workspaces&ws=" + ws.id;
    const older = await post("chat/create", {
      workspaceId: ws.id,
      title: "Earlier chat",
    });
    await page.goto(base + "&tab=chat:" + older.id);
    await page
      .getByRole("tab", { name: "Earlier chat", exact: true })
      .waitFor();
    await page.goto(base + "&tab=chat:" + chat.id);
    const side = page.getByRole("complementary", { name: "Right sidebar" });
    await page
      .getByRole("tab", { name: "Review toolbar", exact: true })
      .waitFor();
    await page.getByRole("button", { name: /^Ports, \d+ workspace ports?$/ }).click();
    const portRow = page.locator('[data-port="' + port + '"]');
    await portRow.hover();
    await portRow.getByRole("button", { name: "Open in Browser", exact: true }).click();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Toggle right sidebar", exact: true }).click();
    const pane = page.getByRole("region", { name: "Workspace browser" });
    const frame = pane.frameLocator("iframe");
    const heading = frame.locator("#toolbar");
    await frame.getByRole("link", { name: "View changes" }).click();
    await heading.waitFor();
    await page.waitForFunction(() =>
      document
        .querySelector('[aria-label="Search or enter URL"]')
        .value.endsWith("/detail.html"),
    );
    await pane.getByLabel("Back", { exact: true }).click();
    await frame.getByRole("heading", { name: "Workspace changes" }).waitFor();
    await pane.getByLabel("Forward", { exact: true }).click();
    await heading.waitFor();
    const reload = pane.getByRole("button", {name: "Reload", exact: true});
    await reload.click();
    await reload.locator("svg.animate-spin").waitFor();
    assert.equal(await reload.getAttribute("aria-busy"), "true");
    await reload.locator("svg.animate-spin").waitFor({state: "detached"});
    await heading.waitFor();
    await page.waitForTimeout(600);
    await page.reload();
    await heading.waitFor();
    const external = [];
    await page.route("**/api/terminal/open-link", (route) => {
      external.push(route.request().postDataJSON().text);
      return route.fulfill({ json: true });
    });
    await frame.getByRole("link", { name: "Documentation" }).click();
    await pane.getByRole("button", { name: "Open link" }).click();
    assert.deepEqual(external, ["https://example.org/docs"]);
    await pane.getByLabel("Browser menu").click();
    await page.getByLabel("Zoom in", { exact: true }).click();
    await page.getByLabel("Zoom in", { exact: true }).click();
    await page.getByRole("menuitem", { name: "Zoom 125%" }).waitFor();
    await page.keyboard.press("Escape");
    const shots = process.env.REVIEW_SCREENSHOTS;
    async function shot(name) {
      if (!shots) return;
      await fs.mkdir(shots, { recursive: true });
      for (const [width, height] of [
        [1440, 900],
        [1180, 800],
      ]) {
        await page.setViewportSize({ width, height });
        for (const theme of ["dark", "light"]) {
          await page.evaluate((t) => {
            document.documentElement.classList.toggle("dark", t === "dark");
            document.documentElement.dataset.theme = t;
          }, theme);
          await page.evaluate(
            () =>
              new Promise((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(resolve)),
              ),
          );
          if (name === "browser") {
            const fits = await pane.evaluate(
              (el) =>
                Math.abs(el.clientWidth - el.parentElement.clientWidth) <= 2,
            );
            assert.ok(fits, "Browser fills the workspace pane");
          }
          if (name === "annotate") await heading.hover();
          await page.screenshot({
            path: path.join(shots, name + "-" + theme + "-" + width + ".png"),
            animations: "disabled",
          });
        }
      }
    }
    await shot("browser");
    await pane.getByRole("button", { name: "Annotate" }).click();
    await heading.hover();
    await shot("annotate");
    await heading.click();
    await page.getByText("#toolbar", { exact: true }).waitFor();
    assert.equal(new URL(page.url()).hash.includes(chat.id), true);
    const attachment = await page.evaluate(
      (key) => JSON.parse(localStorage.getItem(key)).attachments.at(-1),
      "agent-draft:" + chat.repo + ":" + chat.id,
    );
    assert.equal(attachment.kind, "browser_element");
    const context = JSON.parse(attachment.content);
    assert.equal(context.url, "http://127.0.0.1:" + port + "/detail.html");
    assert.equal(context.selector, "#toolbar");
    assert.ok(context.html.includes("Navigation controls"));
    assert.ok(context.styles["font-size"]);
    await shot("composer");
    await page.goto(preview.url + "/#screen=settings&sec=browser");
    await page.getByRole("heading", { name: "Browser", exact: true }).waitFor();
    assert.ok(
      await page
        .getByText("Default search engine", { exact: true })
        .isVisible(),
    );
    await shot("settings");
    await page
      .getByLabel("Default home page", { exact: true })
      .fill("http://127.0.0.1:" + port + "/");
    await page.getByLabel("Default home page", { exact: true }).press("Enter");
    await page.getByLabel("Default search engine", { exact: true }).click();
    await page.getByRole("option", { name: "DuckDuckGo", exact: true }).click();
    await page.getByLabel("Default zoom", { exact: true }).click();
    await page.getByRole("option", { name: "110%", exact: true }).click();
    await page.waitForFunction(async () => {
      const r = await fetch("/api/settings/get", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      return (await r.json()).browserZoom === 110;
    });
    await page.goto(base + "&tab=chat:" + chat.id);
    await page.getByLabel("New tab", { exact: true }).click();
    await page
      .getByRole("group", { name: "New tab actions" })
      .getByRole("menuitem", { name: "New Browser Tab", exact: true })
      .click();
    await frame.getByRole("heading", { name: "Workspace changes" }).waitFor();
    await pane.getByText("110%", { exact: true }).waitFor();
    const address = pane.getByLabel("Search or enter URL");
    await address.fill("workspace search");
    await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/terminal/open-link")),
      address.press("Enter"),
    ]);
    assert.equal(external.at(-1), "https://duckduckgo.com/?q=workspace+search");
    const backgroundErrors = errors.filter((e) =>
      e.includes("/api/activity/presence"),
    );
    if (backgroundErrors.length)
      console.log("Activity presence on page unload", backgroundErrors);
    assert.deepEqual(
      errors.filter((e) => !backgroundErrors.includes(e)),
      [],
    );
    console.log(
      "Ports → navigation → restore → Annotate → existing chat draft; Browser settings passed",
    );
  } finally {
    await browser?.close();
    site?.kill();
    await preview?.close();
    await fs.rm(home, { recursive: true, force: true });
  }
}
smoke().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
