const fs = require("node:fs/promises");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawn } = require("node:child_process");
const { copyFileSync, existsSync } = require("node:fs");

function buildFixture(name, output, desktop = path.resolve("apps/desktop"), go = process.env.GO_BIN || "go") {
  const shared = process.env.SOVIFF_SMOKE_DIR;
  const file = name + (process.platform === "win32" ? ".exe" : "");
  const binary = shared ? path.join(shared, file) : output;
  if (!shared || !existsSync(binary)) {
    const target = shared && process.env.SOVIFF_SMOKE_CACHE ? path.join(process.env.SOVIFF_SMOKE_CACHE, file) : binary;
    execFileSync(go, ["build", "-o", target, "./cmd/" + name], { cwd: desktop, stdio: "inherit" });
    if (binary !== target) copyFileSync(target, binary, fs.constants.COPYFILE_FICLONE);
  }
  if (shared) copyFileSync(binary, output, fs.constants.COPYFILE_FICLONE);
}

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const port = server.address().port;
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function waitForServer(url, proc, listening, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (proc.exitCode !== null) throw new Error(`Preview exited early with code ${proc.exitCode}`);
    try {
      if (listening() && (await fetch(url)).ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Preview did not start at ${url}`);
}

async function startTempPreview(prefix = "soviff-smoke-", env = process.env, options = {}) {
  const root = process.cwd();
  const desktop = path.join(root, "apps", "desktop");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  const state = path.join(dir, "state");
  const assets = path.join(dir, "assets");
  const previewBin = path.join(dir, process.platform === "win32" ? "preview.exe" : "preview");
  const port = options.port || await freePort();
  const address = `127.0.0.1:${port}`;
  const url = `http://${address}`;
  await fs.mkdir(state);
  try {
    buildFixture("preview", previewBin, desktop);
    if (options.devServer) {
      await fs.mkdir(assets);
      await fs.copyFile(path.join(desktop, "frontend", "index.html"), path.join(assets, "index.html"));
    } else if (process.env.SOVIFF_SMOKE_ASSETS) {
      await fs.symlink(process.env.SOVIFF_SMOKE_ASSETS, assets, process.platform === "win32" ? "junction" : "dir");
    } else {
      await fs.cp(path.join(desktop, "frontend", "dist"), assets, { recursive: true, mode: fs.constants.COPYFILE_FICLONE });
    }
  } catch (error) {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    throw error;
  }
  const proc = spawn(previewBin, ["-listen", address, "-state", state, "-assets", assets, "-isolated-accounts", ...(options.fixture ? ["-fixture", options.fixture] : []), ...(options.metrics ? ["-metrics"] : [])], { cwd: desktop, stdio: "pipe", env });
  let log = "";
  proc.stdout.on("data", (chunk) => { log += chunk.toString(); });
  proc.stderr.on("data", (chunk) => { log += chunk.toString(); });
  try {
    await waitForServer(url, proc, () => log.includes("Preview listening at " + url + "\n"));
  } catch (error) {
    proc.kill("SIGTERM");
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    throw new Error(`${error.message}\n${log}`);
  }
  return {
    dir,
    state,
    url,
    process: proc,
    async close() {
      if (proc.exitCode === null) {
        proc.kill("SIGTERM");
        await new Promise((resolve) => {
          const timer = setTimeout(() => {
            proc.kill("SIGKILL");
            resolve();
          }, 3000);
          proc.once("exit", () => {
            clearTimeout(timer);
            resolve();
          });
        });
      }
      await fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    },
  };
}

async function runEntry(script) {
  const { spawnSync } = require("node:child_process");
  const result = spawnSync(process.execPath, [path.resolve(script)], {
    cwd: process.cwd(),
    env: process.env,
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exitCode = result.status || 1;
}

module.exports = { startTempPreview, runEntry, buildFixture };
