import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { prepareAssets } from "./test-assets.mjs";
import { acquireTestLock } from "./test-lock.mjs";
import { browserOptions, localLimits, plan, root } from "./test-plan.mjs";

test("local limits keep a smaller CPU budget and leave CI alone", () => {
  const limits = localLimits({ GOMAXPROCS: "16", GOFLAGS: "-mod=readonly" });
  assert.equal(limits.GOMAXPROCS, "2");
  assert.equal(limits.GOFLAGS, "-mod=readonly -p=1 -parallel=1");
  assert.equal(localLimits({ GOMAXPROCS: "1" }).GOMAXPROCS, "1");
  assert.equal(localLimits({ RAYON_NUM_THREADS: "1" }).RAYON_NUM_THREADS, "1");
  assert.equal(localLimits({ UV_THREADPOOL_SIZE: "64" }).UV_THREADPOOL_SIZE, "2");
  assert.deepEqual(localLimits({ CI: "true" }), {});
});

test("a live run excludes a second run and a stopped process leaves no permanent lock", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "sv-lock-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "build", "lock");
  const release = acquireTestLock(path);
  assert.throws(() => acquireTestLock(path), /already running/);
  assert.equal(readFileSync(path, "utf8"), String(process.pid));
  release();
  assert.equal(existsSync(path), false);
  const exited = spawnSync(process.execPath, ["-e", ""]);
  assert.equal(exited.status, 0);
  writeFileSync(path, String(exited.pid));
  const afterExit = acquireTestLock(path);
  assert.equal(readFileSync(path, "utf8"), String(process.pid));
  writeFileSync(path, String(exited.pid));
  afterExit();
  assert.equal(readFileSync(path, "utf8"), String(exited.pid));
});

test("all focused areas resolve to real tests and avoid unrelated builds", () => {
  for (const AREA of "projectless sidebar chat settings jira gitlab github inbox editor git terminal".split(" ")) {
    const steps = plan("check", { AREA });
    assert.deepEqual(steps.map((step) => step.kind), ["ui", "browser"]);
    assert.ok(steps[0].files.length > 0);
    assert.equal(steps[1].specs.length, 1);
  }
  const both = plan("check", { AREA: "projectless sidebar projectless" });
  assert.deepEqual(both[1].specs, ["projectless-chats", "sidebar-panels"]);
  assert.equal(new Set(both[0].files).size, both[0].files.length);
});

test("single files, exact Go names and individual smoke scripts stay scoped", () => {
  assert.deepEqual(plan("test-ui", { FILE: "apps/desktop/frontend/src/shared/router/hash-router.test.ts" }),
    [{ kind: "ui", files: ["src/shared/router/hash-router.test.ts"] }]);
  assert.deepEqual(plan("test-go", { PKG: "internal/api", TESTS: "TestOne TestTwo" }),
    [{ kind: "go", pkg: "./internal/api", names: ["TestOne", "TestTwo"] }]);
  assert.deepEqual(plan("smoke", { SPEC: "sidebar sidebar" }), [{ kind: "browser", specs: ["sidebar"] }]);
  for (const [command, options] of [
    ["check", {}], ["check", { AREA: "missing" }], ["test-ui", {}], ["test-ui", { FILE: "../test.ts" }],
    ["test-go", {}], ["test-go", { PKG: "./..." }], ["test-go", { PKG: "internal/api", TESTS: ".*" }],
    ["test-go", { PKG: "internal/api", TESTS: " " }],
    ["smoke", { SPEC: "" }], ["smoke", { SPEC: "../script" }], ["test", { AREA: "sidebar" }],
    ["test-race", { PKG: "" }], ["smoke-all", { SPEC: "sidebar" }], ["test-perf", { FILE: "src/other.test.ts" }],
    ["check", { AREA: "chat", SPEC: "projectless-chats" }], ["smoke", { AREA: "chat" }],
  ]) assert.throws(() => plan(command, options));
});

test("the browser runner isolates profiles and keeps screenshots only when requested", () => {
  const dir = join(tmpdir(), "scenario");
  const step = browserOptions("projectless-chats", {}, dir);
  assert.equal(step.TMPDIR, dir);
  assert.equal(step.REVIEW_BROWSER, "chromium");
  assert.equal(step.REVIEW_SCREENSHOTS, undefined);
  assert.equal(browserOptions("status-bar", {}, dir).REVIEW_SCREENSHOTS, join(dir, "shots"));
  assert.equal(browserOptions("performance", {}, dir).REVIEW_BROWSER, "webkit");
  const shots = browserOptions("projectless-chats", { SHOTS: dir, BROWSER: "webkit" }, dir);
  assert.equal(shots.SMOKE_SHOTS, join(dir, "projectless-chats"));
  assert.equal(shots.REVIEW_SCREENSHOTS, shots.SMOKE_SHOTS);
  assert.equal(shots.WEBKIT, "1");
  assert.throws(() => browserOptions("sidebar", { BROWSER: "none" }, dir));
});

test("the full suite retains the build and every Go package, with benchmarks separate", () => {
  const steps = plan("test", {});
  assert.deepEqual(steps.map((step) => step.kind), ["runner", "styles", "ui", "build", "go"]);
  assert.deepEqual(steps[2].files, []);
  assert.equal(steps[4].pkg, "./...");
  const all = plan("smoke-all", {})[0].specs;
  const perf = plan("test-perf", {})[0].specs;
  assert.ok(perf.every((name) => !all.includes(name)));
  assert.ok(["provider-runtime", "chat", "sidebar"].every((spec) => all.includes(spec)));
  assert.deepEqual([...all, ...perf, "windows-native", "harness"].map((name) => name + "-smoke.cjs").sort(),
    readdirSync(join(root, "tests")).filter((name) => name.endsWith("-smoke.cjs")).sort());
});

test("UI cache invalidates on edits, removals and changed build settings and never reuses a failed build", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "sv-cache-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cache = join(dir, "cache");
  const source = join(dir, "src", "menu.css");
  mkdirSync(join(dir, "src"));
  mkdirSync(cache);
  let count = 0;
  const build = async (out) => {
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, "index.html"), String(++count));
  };
  const check = (env = {}) => prepareAssets(dir, cache, env, build);
  writeFileSync(source, "button {}");
  const out = await check();
  await check();
  assert.equal(count, 1);
  writeFileSync(source, "header {}");
  await check();
  rmSync(source);
  await check();
  await check({ VITE_FEATURE: "1" });
  assert.equal(count, 4);
  rmSync(join(out, "index.html"));
  await check({ VITE_FEATURE: "1" });
  await assert.rejects(prepareAssets(dir, cache, {}, async () => { throw new Error("failed"); }));
  await check({ VITE_FEATURE: "1" });
  await check({ FRESH: "1", VITE_FEATURE: "1" });
  assert.equal(count, 7);
  await assert.rejects(prepareAssets(dir, cache, {}, async (out) => {
    await build(out);
    writeFileSync(source, "footer {}");
  }), /changed during the build/);
  await check();
  assert.equal(count, 9);
});
