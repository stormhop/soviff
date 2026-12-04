const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawn } = require("node:child_process");
const { once } = require("node:events");
const { parseArgs } = require("node:util");
function playwrightModule() {
  if (process.env.PLAYWRIGHT_MODULE) return process.env.PLAYWRIGHT_MODULE;
  try {
    return require.resolve("playwright");
  } catch (error) {
    if (error.code !== "MODULE_NOT_FOUND") throw error;
    return path.join(
      os.homedir(),
      "GolandProjects/kurlo/node_modules/playwright",
    );
  }
}
const { chromium } = require(playwrightModule());
const root = path.resolve(__dirname, "..");
const desktop = path.join(root, "apps/desktop");
const reports = path.join(root, "reports/orca-ui");
const { values } = parseArgs({
  options: Object.fromEntries(
    ["screens", "port", "state", "run"].map((key) => [key, { type: "string" }]),
  ),
});
const sizes = [
  [1440, 900],
  [1180, 800],
];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function start(dir) {
  const binary = path.join(dir, "preview");
  const frontend = path.join(desktop, "frontend");
  const assets = path.join(dir, "dist");
  execFileSync(
    process.execPath,
    [
      path.join(frontend, "node_modules/vite/bin/vite.js"),
      "build",
      "--outDir",
      assets,
      "--logLevel",
      "error",
    ],
    { cwd: frontend, stdio: "inherit" },
  );
  execFileSync("go", ["build", "-o", binary, "./cmd/preview"], {
    cwd: desktop,
  });
  const proc = spawn(
    binary,
    [
      "-assets",
      assets,
      "-listen",
      "127.0.0.1:" + (values.port || 0),
      "-fixture",
      "orca-parity",
      "-state",
      path.resolve(values.state || dir),
    ],
    { cwd: desktop, stdio: ["ignore", "pipe", "inherit"] },
  );
  const closed = once(proc, "exit");
  const url = await Promise.race([
    once(proc.stdout, "data").then(([chunk]) => {
      const match = /Preview listening at (http:\/\/127\.0\.0\.1:\d+)/.exec(
        chunk.toString(),
      );
      if (!match) throw Error("Unexpected preview startup: " + chunk);
      return match[1];
    }),
    closed.then(([code]) => {
      throw Error("Preview exited during startup: " + code);
    }),
  ]);
  return {
    url,
    close: async () => {
      proc.kill("SIGTERM");
      await closed;
    },
  };
}

async function post(url, method, data) {
  const r = await fetch(url + "/api/" + method, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!r.ok) throw Error(method + ": " + (await r.text()));
  return r.json();
}

async function capture(
  browser,
  url,
  record,
  theme,
  width,
  height,
  layout,
  file,
) {
  const { id, route, show } = record;
  const tabs = structuredClone(layout);
  if (id === "combined-diff" || id === "browser") {
    const diff = id === "combined-diff";
    const extra = {
      ...tabs.tabs[2],
      id: diff ? "changes" : "browser",
      entityId: diff ? "diff:working" : "atlas-browser",
      contentType: diff ? "diff" : "browser",
      label: diff ? "Working changes" : "Browser",
    };
    tabs.tabs.push(extra);
    tabs.groups[0].tabOrder.push(extra.id);
  }
  await post(url, "workspace/layout/set", {
    workspaceId: "pagination",
    layout: tabs,
  });
  await post(url, "settings/set", {
    patch: {
      themeMode: theme,
      onboarding: {
        done: id !== "onboarding",
        step: id === "onboarding" ? 0 : 4,
        completed: [],
      },
    },
  });
  const page = await browser.newPage({
    viewport: { width, height },
    colorScheme: theme,
    deviceScaleFactor: 1,
    locale: "en-US",
    timezoneId: "UTC",
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  try {
    await page.clock.setFixedTime(new Date("2026-12-04T10:05:00Z"));
    await page.addInitScript(() => {
      localStorage.setItem("split-diff-open", "true");
      localStorage.setItem(
        "hunklo.right.panel.pagination",
        JSON.stringify("Source Control"),
      );
    });
    await page.goto(url + "/" + route);
    try {
      await show(page);
    } catch (error) {
      if (error.name !== "TimeoutError") throw error;
      await page.goto("about:blank");
      await page.goto(url + "/" + route);
      await show(page);
    }
    await page.waitForFunction(
      (dark) => document.documentElement.classList.contains("dark") === dark,
      theme === "dark",
    );
    await page.evaluate(() => document.fonts.ready);
    const options = {
      animations: "disabled",
      caret: "hide",
      style: "* {scroll-behavior:auto !important;}",
    };
    let previous;
    for (let attempt = 0; attempt < 12; attempt++) {
      await sleep(180);
      const png = await page.screenshot(options);
      if (previous?.equals(png)) {
        if (errors.length) throw Error(errors.join("\n"));
        await fs.writeFile(file, png);
        return;
      }
      previous = png;
    }
    throw Error("Screen did not settle");
  } finally {
    await page.close();
  }
}

function html(rows) {
  return (
    `<!doctype html><meta charset="utf-8"><title>Orca parity</title><style>body{font:16px system-ui;margin:2rem;color:#222}section{border-top:1px solid #ccc}figure{display:inline-block;width:23%;margin:.5%}img{width:100%}td,th{text-align:left;padding:.3rem}</style><h1>Orca parity</h1>` +
    rows
      .map((row) => {
        const images = [
          ["Orca", row.reference],
          ["Hunklo", row.shot],
          ["50% overlay", row.overlay],
          ["Pixel difference", row.diff],
        ].filter(([, src]) => src);
        const metrics = row.percent
          ? Object.entries(row.percent)
              .map(
                ([k, v]) =>
                  `<tr><td>${escapeHTML(k)}</td><td>${v.toFixed(3)}%</td></tr>`,
              )
              .join("")
          : "";
        return `<section><h2>${row.id} · ${row.theme} · ${row.width} × ${row.height}</h2><p>${row.error ? escapeHTML(row.error) : row.percent ? "Compared" : "Hunklo only"}</p>${images.map(([name, src]) => `<figure><a href="${src}"><img loading="lazy" src="${src}"></a><figcaption>${name}</figcaption></figure>`).join("")}${metrics ? "<table>" + metrics + "</table>" : ""}</section>`;
      })
      .join("")
  );
}
function escapeHTML(s) {
  return String(s).replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c],
  );
}

async function main() {
  const { screens } = await import("./parity/screens.mjs");
  const ref = process.env.PARITY_REFERENCE_DIR || path.join(reports, "ref");
  let manifest;
  try {
    manifest = JSON.parse(
      await fs.readFile(path.join(ref, "screens.json"), "utf8"),
    );
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  const records = manifest
    ? Array.isArray(manifest)
      ? manifest
      : manifest.screens
    : Object.keys(screens).map((id) => ({ id }));
  const ids = values.screens
    ? values.screens.split(",")
    : records.map((r) => r.id);
  for (const id of ids)
    if (!Object.hasOwn(screens, id)) throw Error("Unknown screen: " + id);
  const run =
    values.run ||
    new Date().toISOString().replace(/[:.]/g, "-") + "-" + process.pid;
  if (!/^[a-zA-Z0-9_-]+$/.test(run)) throw Error("Invalid run name");
  const out = path.join(reports, "parity", run);
  await fs.mkdir(out, { recursive: true });
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "hunklo-parity-"));
  let preview, browser;
  const rows = [];
  try {
    preview = await start(dir);
    const diffBin = path.join(dir, "paritydiff");
    execFileSync("go", ["build", "-o", diffBin, "./cmd/paritydiff"], {
      cwd: desktop,
    });
    browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
    });
    const layout = await post(preview.url, "workspace/layout/get", {
      workspaceId: "pagination",
    });
    for (const id of ids)
      for (const theme of ["dark", "light"])
        for (const [width, height] of sizes) {
          const base = [id, theme, width].join("-");
          const row = { id, theme, width, height };
          rows.push(row);
          try {
            await capture(
              browser,
              preview.url,
              { id, ...screens[id] },
              theme,
              width,
              height,
              layout,
              path.join(out, base + ".png"),
            );
            row.shot = base + ".png";
            const refFile = path.join(ref, base + ".png");
            const exists = await fs.stat(refFile).catch((e) => {
              if (e.code !== "ENOENT") throw e;
            });
            if (exists) {
              const zones =
                records.find((r) => r.id === id)?.zones?.[width] || {};
              row.percent = JSON.parse(
                execFileSync(diffBin, [
                  refFile,
                  path.join(out, row.shot),
                  path.join(out, base),
                  JSON.stringify(zones),
                ]),
              );
              row.reference = path.relative(out, refFile);
              row.overlay = base + "-overlay.png";
              row.diff = base + "-diff.png";
            }
          } catch (e) {
            row.error = e.message;
            process.exitCode = 1;
            console.error(base, e.message.split("\n")[0]);
          }
        }
    await fs.writeFile(
      path.join(out, "summary.json"),
      JSON.stringify(rows, null, 2) + "\n",
    );
    await fs.writeFile(path.join(out, "index.html"), html(rows));
    console.log(path.join(out, "index.html"));
  } finally {
    if (browser) await browser.close();
    if (preview) await preview.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
