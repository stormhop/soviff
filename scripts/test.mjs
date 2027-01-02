import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { constants, getPriority, setPriority, tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { browserFor, browserOptions, desktop, frontend, localLimits, plan, root } from "./test-plan.mjs";
import { prepareAssets } from "./test-assets.mjs";
import { acquireTestLock } from "./test-lock.mjs";

const env = { ...process.env, ...localLimits(process.env) };
const windows = process.platform === "win32";
const node = process.execPath;
const go = env.GO_BIN || "go";
const lock = join(root, "build", ".local-tests.pid");
let child;
let interrupted;

function stop(signal) {
  interrupted = signal;
  if (!child?.pid) return;
  const active = child;
  const send = (name) => {
    try {
      if (windows) active.kill(name);
      else process.kill(-active.pid, name);
    } catch (error) {
      if (error.code !== "ESRCH") throw error;
    }
  };
  send(signal);
  const timer = setTimeout(() => send("SIGKILL"), 4000);
  timer.unref();
  active.once("close", () => clearTimeout(timer));
}

function run(bin, args, cwd = root, vars = env, onLine) {
  if (interrupted) throw new Error("Test run interrupted.");
  console.log("›", bin === node ? "node" : bin, ...args);
  return new Promise((ok, fail) => {
    child = spawn(bin, args, {
      cwd, env: vars, detached: !windows,
      stdio: onLine ? ["inherit", "pipe", "inherit"] : "inherit",
    });
    if (onLine) {
      createInterface({ input: child.stdout }).on("line", (line) => {
        console.log(line);
        onLine(line);
      });
    }
    child.once("error", fail);
    child.once("close", (code, signal) => {
      child = undefined;
      if (code === 0 && !interrupted) ok();
      else fail(new Error(`Test step stopped (${signal ?? code}).`));
    });
  });
}

function npm(script) {
  return windows
    ? run(env.ComSpec || "cmd.exe", ["/d", "/c", "npm.cmd", "run", script], frontend)
    : run("npm", ["run", script], frontend);
}

async function goTest({ pkg, names }) {
  const args = ["test", ...(!windows ? ["-race"] : [])];
  if (!names.length) return run(go, [...args, pkg], desktop);
  const remaining = new Set(names);
  await run(go, [...args, "-v", "-run", `^(${names.join("|")})$`, pkg], desktop, env, (line) => {
    const name = /^=== RUN\s+(\w+)$/.exec(line)?.[1];
    if (name) remaining.delete(name);
  });
  if (remaining.size) throw new Error("Go tests not found in " + pkg + ": " + [...remaining].join(", "));
}

async function smoke(specs) {
  const browser = browserFor(specs[0], env);
  try {
    createRequire(import.meta.url).resolve(env.PLAYWRIGHT_MODULE || "playwright");
  } catch {
    throw new Error("Install Playwright with npm install --workspaces=false and npx playwright install " + browser);
  }
  const dir = mkdtempSync(join(tmpdir(), "sv-test-"));
  try {
    const cache = join(desktop, "build/test-cache");
    mkdirSync(cache, { recursive: true });
    const vars = { ...env, SOVIFF_SMOKE_DIR: dir, SOVIFF_SMOKE_CACHE: cache };
    if (specs.some((spec) => spec !== "vite-dev")) {
      vars.SOVIFF_SMOKE_ASSETS = await prepareAssets(frontend, cache, env, (out) =>
        run(node, ["node_modules/vite/bin/vite.js", "build", "--outDir", out, "--emptyOutDir", "--logLevel", "warn"], frontend),
      );
    }
    const failed = [];
    for (const [index, spec] of specs.entries()) {
      const temp = mkdtempSync(join(dir, "s-"));
      const step = browserOptions(spec, vars, temp);
      if (step.REVIEW_SCREENSHOTS) mkdirSync(step.REVIEW_SCREENSHOTS, { recursive: true });
      console.log(`[${index + 1}/${specs.length}] ${spec}`);
      try {
        await run(node, ["tests/" + spec + "-smoke.cjs"], root, step);
      } catch (error) {
        if (interrupted || process.argv[2] !== "smoke-all") throw error;
        console.error(spec, error.message);
        failed.push(spec);
      } finally {
        rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
      }
    }
    if (failed.length) throw new Error(`Browser failures: ${failed.join(", ")}`);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}

async function main() {
  const steps = plan(process.argv[2], env);
  if (env.PLAN === "1") {
    console.log(JSON.stringify(steps, null, 2));
    return;
  }
  if (!env.CI) {
    process.once("exit", acquireTestLock(lock));
    const priority = constants.priority.PRIORITY_BELOW_NORMAL;
    if (getPriority(0) < priority) setPriority(0, priority);
    console.log(`Local tests · one step at a time · GOMAXPROCS=${env.GOMAXPROCS} · one Vitest worker`);
  }
  process.on("SIGINT", () => stop("SIGINT"));
  process.on("SIGTERM", () => stop("SIGTERM"));
  if (!windows) process.on("SIGHUP", () => stop("SIGHUP"));
  for (const step of steps) {
    if (step.kind === "runner") await run(node, ["--test", "--test-concurrency=1", "scripts/test-plan.test.mjs", "scripts/icon-assets.test.mjs"]);
    if (step.kind === "styles") await npm("check:styles");
    if (step.kind === "build") await npm("build");
    if (step.kind === "ui") await run(node, ["node_modules/vitest/vitest.mjs", "run", ...step.files], frontend);
    if (step.kind === "go") await goTest(step);
    if (step.kind === "browser") await smoke(step.specs);
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = interrupted ? 128 + constants.signals[interrupted] : 1;
});
