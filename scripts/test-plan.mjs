import { readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("../", import.meta.url));
export const desktop = join(root, "apps/desktop");
export const frontend = join(desktop, "frontend");

const areas = new Map([
  ["projectless", [["entities/ui-layout/model/sidebar-panel", "shared/router/hash-router", "widgets/tab-bar/NewTabMenu.row"], "projectless-chats"]],
  ["sidebar", [["widgets/sidebar/ui/SidebarNav", "widgets/sidebar/model/sidebar-rows", "widgets/sidebar/model/sidebar-lists", "widgets/sidebar/model/unified-sidebar-list", "widgets/sidebar/ui/SidebarViewport"], "sidebar-panels"]],
  ["inbox", [["widgets/sidebar/ui/inbox/model", "widgets/sidebar/ui/inbox/EventRow", "widgets/sidebar/ui/inbox/EventDetails"], "service-events"]],
  ["chat", [["entities/session/model/chat-status", "widgets/native-chat/transcript/lib/follow-glide"], "chat-follow"]],
  ["settings", [["pages/settings/ui/settings", "pages/settings/ui/SettingRow"], "settings"]],
  ["jira", [["pages/tasks/jira/field-operations", "pages/tasks/jira/helpers"], "jira-description"]],
  ["gitlab", [["pages/tasks/gitlab/merge-card", "pages/tasks/gitlab/filters", "pages/tasks/ReviewDiscussion"], "gitlab-review-tools"]],
  ["github", [["pages/tasks/ReviewDiscussion", "pages/tasks/TaskMarkdown"], "github-review"]],
  ["editor", [["widgets/editor/monaco-syntax", "widgets/editor/diff-viewport"], "editor-diff"]],
  ["git", [["widgets/right-sidebar/SourceControl", "widgets/right-sidebar/git-file-tree"], "git-state"]],
  ["tasks", [["features/work-task/selection", "features/work-task/task-names", "features/work-task/publish", "widgets/work-task/task-progress", "entities/work-task/model/work-tasks"], "work-tasks"]],
  ["terminal", [["widgets/terminal-pane/TerminalPane", "widgets/terminal-pane/transport"], "terminal-settings"]],
]);

const words = (value) => [...new Set(value?.trim().split(/\s+/).filter(Boolean) ?? [])];
const present = (file) => statSync(file, { throwIfNoEntry: false })?.isFile();

function testFile(file) {
  const short = file.replaceAll("\\", "/").replace(/^\.\//, "").replace(/^apps\/desktop\/frontend\//, "").replace(/^src\//, "");
  if (/^[\w./-]+$/.test(short) && !short.includes("..") && !short.startsWith("/")) {
    for (const suffix of ["", ".test.ts", ".test.tsx"]) {
      const path = "src/" + short + suffix;
      if (/\.test\.tsx?$/.test(path) && present(join(frontend, path))) return path;
    }
  }
  throw new Error("Unknown Vitest file " + file);
}

function goSelection(env) {
  const pkg = (env.PKG ?? "").replaceAll("\\", "/").replace(/^\.\//, "").replace(/^apps\/desktop\//, "");
  if (!/^(?:\.|[\w-]+(?:\/[\w-]+)*)$/.test(pkg) || !statSync(join(desktop, pkg), { throwIfNoEntry: false })?.isDirectory())
    throw new Error("Choose one Go package with PKG=internal/api or PKG=.");
  const names = words(env.TESTS);
  if ((env.TESTS !== undefined && !names.length) || names.some((name) => !/^(?:Test|Fuzz|Example)\w+$/.test(name)))
    throw new Error("TESTS accepts exact top-level test names separated by spaces.");
  return { pkg: pkg === "." ? "." : "./" + pkg, names };
}

const perf = ["performance", "navigation-performance", "syntax-speed"];
const reports = new Set(["agent-cycle", "antigravity", "chat-model-picker", "editor-diff-opening", "harness",
  "onboarding", "provider-runtime", "status-bar", "team-approval"]);

export function browserFor(spec, env) {
  const browser = env.BROWSER || env.REVIEW_BROWSER || (env.WEBKIT || perf.includes(spec) ? "webkit" : "chromium");
  if (!["chromium", "webkit"].includes(browser)) throw new Error("Use BROWSER=chromium or BROWSER=webkit.");
  return browser;
}

export function browserOptions(spec, env, dir) {
  const browser = browserFor(spec, env);
  const vars = { ...env, REVIEW_BROWSER: browser, TMPDIR: dir, TMP: dir, TEMP: dir };
  if (browser === "webkit") vars.WEBKIT = "1";
  else delete vars.WEBKIT;
  if (env.SHOTS) {
    for (const key of ["SMOKE_SHOTS", "REVIEW_SCREENSHOTS", "TASK_SHOTS", "ACTIVITY_SHOTS", "SCREENSHOT_DIR", "SHOTS"])
      vars[key] = resolve(env.SHOTS, spec);
  } else if (reports.has(spec) && !vars.REVIEW_SCREENSHOTS) {
    vars.REVIEW_SCREENSHOTS = join(dir, "shots");
  }
  return vars;
}
const smokeNames = () => readdirSync(join(root, "tests"))
  .filter((name) => name.endsWith("-smoke.cjs") && name !== "windows-native-smoke.cjs")
  .map((name) => name.slice(0, -10)).sort();

export function plan(target, env) {
  const selectors = { AREA: "check", FILE: "test-ui", PKG: "test-go", TESTS: "test-go", SPEC: "smoke" };
  for (const [option, command] of Object.entries(selectors)) {
    if (env[option] !== undefined && command !== target)
      throw new Error(`Use make ${command} with ${option}. No tests started.`);
  }
  const result = [];
  const unit = (paths) => result.push({ kind: "ui", files: [...new Set(paths.map(testFile))] });
  const browser = (names) => {
    const known = smokeNames();
    for (const name of names) {
      if (!known.includes(name)) throw new Error("Unknown browser scenario " + name);
    }
    if (!names.length) throw new Error("Choose a browser scenario with SPEC=projectless-chats.");
    result.push({ kind: "browser", specs: [...new Set(names)] });
  };
  if (target === "check") {
    const selected = words(env.AREA);
    if (!selected.length || selected.some((name) => !areas.has(name)))
      throw new Error("Choose AREA from " + [...areas.keys()].join(", ") + ".");
    unit(selected.flatMap((name) => areas.get(name)[0]));
    browser(selected.map((name) => areas.get(name)[1]));
  } else if (target === "test-ui") {
    const files = words(env.FILE);
    if (!files.length) throw new Error("Choose FILE=src/shared/router/hash-router.test.ts.");
    unit(files);
  } else if (target === "test-go") {
    result.push({ kind: "go", ...goSelection(env) });
  } else if (target === "test" || target === "test-race") {
    if (target === "test") {
      result.push({ kind: "runner" }, { kind: "styles" }, { kind: "ui", files: [] }, { kind: "build" });
    }
    result.push({ kind: "go", pkg: "./...", names: [] });
  } else if (target === "test-runner") {
    result.push({ kind: "runner" });
  } else if (target === "smoke") {
    browser(env.SPEC === undefined ? ["sse-transport", "windows-platform"] : words(env.SPEC));
  } else if (target === "smoke-all") {
    browser(smokeNames().filter((name) => !perf.includes(name) && name !== "harness"));
  } else if (target === "smoke-vite-dev") {
    browser(["vite-dev"]);
  } else if (target === "test-perf") {
    browser(perf);
  } else {
    throw new Error("Unknown test command " + target);
  }
  return result;
}

export function localLimits(env) {
  if (env.CI) return {};
  const limit = (key) => env[key] === "1" ? "1" : "2";
  return {
    GOMAXPROCS: limit("GOMAXPROCS"),
    GOFLAGS: [env.GOFLAGS, "-p=1", "-parallel=1"].filter(Boolean).join(" "),
    RAYON_NUM_THREADS: limit("RAYON_NUM_THREADS"),
    UV_THREADPOOL_SIZE: limit("UV_THREADPOOL_SIZE"),
  };
}
