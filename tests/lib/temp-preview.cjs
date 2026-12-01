const fs = require("node:fs/promises");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawn } = require("node:child_process");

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

async function waitForServer(url, proc, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (proc.exitCode !== null) throw new Error(`Preview exited early with code ${proc.exitCode}`);
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Preview did not start at ${url}`);
}

async function startTempPreview(prefix = "hunklo-smoke-") {
  const root = process.cwd();
  const desktop = path.join(root, "apps", "desktop");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  const state = path.join(dir, "state");
  const previewBin = path.join(dir, "preview");
  const port = await freePort();
  const address = `127.0.0.1:${port}`;
  const url = `http://${address}`;
  await fs.mkdir(state);
  try {
    execFileSync(process.env.GO_BIN || "/usr/local/go/bin/go", ["build", "-o", previewBin, "./cmd/preview"], {
      cwd: desktop,
      stdio: "inherit",
    });
  } catch (error) {
    await fs.rm(dir, { recursive: true, force: true });
    throw error;
  }
  const proc = spawn(previewBin, ["-listen", address, "-state", state], { cwd: desktop, stdio: "pipe" });
  let log = "";
  proc.stdout.on("data", (chunk) => { log += chunk.toString(); });
  proc.stderr.on("data", (chunk) => { log += chunk.toString(); });
  try {
    await waitForServer(url, proc);
  } catch (error) {
    proc.kill("SIGTERM");
    await fs.rm(dir, { recursive: true, force: true });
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
      await fs.rm(dir, { recursive: true, force: true });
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

module.exports = { startTempPreview, runEntry };
