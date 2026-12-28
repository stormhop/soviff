const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const playwright = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke() {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "soviff-stats-home-"));
  let preview, browser;
  try {
    const fake = path.join(home, "codex");
    const fixture = JSON.parse(
      await fs.readFile(
        "apps/desktop/internal/provider/testdata/codex/rate-limits-example.json",
        "utf8",
      ),
    );
    for (const w of [fixture.rateLimits.primary, fixture.rateLimits.secondary])
      w.resetsAt = Math.floor(Date.now() / 1000) + w.windowDurationMins * 60;
    await fs.writeFile(
      fake,
      `#!${process.execPath}
const limits=${JSON.stringify(fixture)};
require("node:readline").createInterface({input:process.stdin}).on("line",line=>{const m=JSON.parse(line);if(m.id!==undefined)process.stdout.write(JSON.stringify({id:m.id,result:m.method==="account/rateLimits/read"?limits:{}})+"\\n")});
`,
      { mode: 0o700 },
    );
    preview = await startTempPreview("soviff-usage-", {
      ...process.env,
      HOME: home,
      PATH: home + ":" + process.env.PATH,
      CODEX_HOME: path.join(home, "profile"),
      CLAUDE_CONFIG_DIR: path.join(home, "claude"),
    });
    browser =
      await playwright[process.env.REVIEW_BROWSER || "chromium"].launch();
    const page = await browser.newPage({ reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    const post = async (route, data = {}) => {
      const res = await page.request.post(preview.url + "/api/" + route, {
        data,
      });
      assert.ok(res.ok(), await res.text());
      return res.json();
    };
    const repo = path.join(preview.dir, "Workbench");
    await fs.mkdir(repo);
    execFileSync("git", ["init", "-q", repo]);
    const project = await post("project/add", { path: repo });
    const [ws] = await post("workspaces/list", { projectId: project.id });
    const empty = await post("stats/read", { days: 7 });
    assert.equal(empty.chats, 0);
    execFileSync("python3", [
      "-c",
      `
import sqlite3,sys,datetime
db=sqlite3.connect(sys.argv[1])
now=datetime.datetime.now(datetime.timezone.utc)
for i,(title,provider,model) in enumerate([('Review keyboard navigation in the project tree and keep the selected file visible while scrolling','codex','gpt-6.3-astra'),('Improve workspace search','claude','Opus'),('Update release notes','codex','Custom model')]):
    chat='sample-'+str(i)
    db.execute("INSERT INTO threads(id,workspace_id,repo,title,provider,model,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)",(chat,sys.argv[2],sys.argv[4],title,provider,model,now.isoformat(),now.isoformat()))
    for day in range(38):
        if (day+i)%4==0: continue
        ended=(now-datetime.timedelta(days=day,minutes=i)).strftime('%Y-%m-%dT%H:%M:%SZ')
        tokens=(1+(day*11+i*7)%19)*(4210+900*i)
        db.execute("INSERT INTO usage_turn(id,thread_id,ended,provider,model,project_id,input,output,cached,cost) VALUES(?,?,?,?,?,?,?,?,?,?)",(chat+'-'+str(day),chat,ended,provider,model,sys.argv[3],tokens,tokens//5,tokens//3,tokens/90000 if i==1 else None))
db.commit()
`,
      path.join(preview.state, "soviff.db"),
      ws.id,
      project.id,
      repo,
    ]);
    await post("usage/read", { provider: "codex", action: "refresh" });
    await post("settings/set", { patch: { uiLanguage: "en" } });
    await page.goto(preview.url + "/#screen=settings&sec=appearance");
    await page
      .getByRole("button", { name: "Stats & Usage", exact: true })
      .click();
    const stats = page.locator(".usage-stats");
    await stats.getByRole("heading", { name: "Breakdown" }).waitFor();
    await stats.getByRole("radiogroup", { name: "Usage period" }).getByRole("radio", { name: "7 d", exact: true }).click();
    const plot = stats.getByRole("slider", { name: "Usage over time" });
    const lastPoint = (n) => page.waitForFunction((max) => document.querySelector(".usage-chart-plot")?.getAttribute("aria-valuemax") === max, String(n - 1));
    await lastPoint(7);
    const seven = await post("stats/read", { days: 7 }),
      ninety = await post("stats/read", { days: 90 });
    assert.ok(ninety.sessions[0].turns > seven.sessions[0].turns);
    assert.ok(ninety.buckets.filter((b) => b.model === "gpt-6.3-astra").every((b) => b.cost > 0 && b.unpriced === 0));
    await stats.getByRole("radiogroup", { name: "Usage period" }).getByRole("radio", { name: "90 d", exact: true }).click();
    await lastPoint(90);
    const box = await plot.boundingBox();
    await page.mouse.move(box.x + box.width - 2, box.y + 40);
    await stats.locator(".usage-chart-tip").getByText("Total", { exact: true }).waitFor();
    const previousViewport = page.viewportSize();
    for (const width of [920, 1180, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      for (const view of ["Model", "Project", "Chat", "Day"]) {
        await stats.getByRole("radio", { name: view, exact: true }).click();
        const layout = await stats.evaluate((node) => ({
          overflow: node.scrollWidth - node.clientWidth,
          wrapped: [...node.querySelectorAll(".usage-table td:not(:nth-child(2))")].filter((cell) => {
            const range = document.createRange();
            range.selectNodeContents(cell);
            return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size > 1;
          }).length,
        }));
        assert.deepEqual(layout, { overflow: 0, wrapped: 0 }, view + " at " + width);
      }
    }
    await page.setViewportSize(previousViewport);
    await stats.getByRole("radiogroup", { name: "Usage period" }).getByRole("radio", { name: "30 d", exact: true }).click();
    const shots = process.env.REVIEW_SCREENSHOTS;
    if (shots) await fs.mkdir(shots, { recursive: true });
    for (const provider of ["All providers", "Codex", "Claude"]) {
      await stats.getByLabel("Usage provider").click();
      await page.getByRole("menuitemradio", { name: provider, exact: true }).click();
      await stats.locator(".usage-metrics").waitFor();
      if (provider === "Codex") {
        await stats.getByText("Window history (2)").click();
        await stats.locator(".usage-history").waitFor();
      }
      if (shots)
        for (const [width, height] of [
          [1440, 900],
          [1180, 800],
        ])
          for (const theme of ["dark", "light"]) {
            await page.setViewportSize({ width, height });
            await post("settings/set", { patch: { themeMode: theme } });
            await page.waitForFunction(
              (t) =>
                document.documentElement.classList.contains("dark") ===
                (t === "dark"),
              theme,
            );
            await page.mouse.move(1, 1);
            await page.screenshot({
              path: path.join(
                shots,
                provider.toLowerCase() + "-" + theme + "-" + width + ".png",
              ),
              animations: "disabled",
            });
          }
    }
    if (shots) {
      await stats.getByLabel("Usage provider").click();
      await page.getByRole("menuitemradio", { name: "All providers", exact: true }).click();
      await post("settings/set", { patch: { uiLanguage: "ru", themeMode: "dark" } });
      await stats.getByRole("radio", { name: "Чат", exact: true }).click();
      await page.setViewportSize({ width: 1180, height: 1300 });
      await page.mouse.move(1, 1);
      await page.screenshot({ path: path.join(shots, "ru-chats.png"), animations: "disabled" });
      await stats.getByRole("radio", { name: "Токены", exact: true }).click();
      await stats.getByRole("radio", { name: "Модель", exact: true }).click();
      const area = await stats.locator(".usage-chart-plot").boundingBox();
      await page.mouse.move(area.x + area.width * 0.6, area.y + 60);
      await page.screenshot({ path: path.join(shots, "ru-tokens.png"), animations: "disabled" });
      await post("settings/set", { patch: { uiLanguage: "en" } });
      await stats.getByRole("radio", { name: "Cost", exact: true }).click();
    }
    await stats.getByRole("radio", { name: "Chat", exact: true }).click();
    const download = page.waitForEvent("download");
    await stats.getByRole("button", { name: "Save summary as PNG" }).click();
    const file = await download;
    assert.equal(file.suggestedFilename(), "soviff-usage.png");
    const bytes = await fs.readFile(await file.path());
    assert.equal(bytes.subarray(1, 4).toString(), "PNG");
    assert.ok(bytes.length > 2000);
    const cardHasText = await page.evaluate(async (base64) => {
      const image = new Image();
      image.src = "data:image/png;base64," + base64;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(image, 0, 0);
      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let contrasting = 0;
      for (let i = 4; i < pixels.length; i += 4)
        if (Math.abs(pixels[i] - pixels[0]) > 70 && pixels[i + 3] === 255)
          contrasting++;
      return canvas.width >= 460 && contrasting > 500;
    }, bytes.toString("base64"));
    assert.ok(cardHasText, "Expected visible text in the saved PNG");
    await stats
      .getByRole("button", { name: "Improve workspace search" })
      .click();
    await page.waitForURL(/chat(%3A|:)sample-1/);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await preview?.close();
    await fs.rm(home, { recursive: true, force: true });
  }
}
smoke().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
