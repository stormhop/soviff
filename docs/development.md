# Development

## Build and run

**Prerequisites**

- Go 1.26.11 or later (pinned by `toolchain` in `go.work`)
- Node.js 22.12+
- Xcode Command Line Tools

### macOS

**Dev mode** with Vite hot reload and background Go rebuilds:

```bash
git clone https://github.com/stormhop/soviff
cd soviff/apps/desktop/frontend && npm ci && cd ../../..
make dev
```

A new Go build is applied when you quit the dev app with ⌘Q. Use `PORT=5177 make dev` to pick another frontend port.

**Production build**, signed ad hoc:

```bash
make build
make run
```

The app is written to `apps/desktop/build/bin/Soviff.app`.

The Command Line Tools build includes `icon.icns`. With Xcode 26 or later selected, the build also compiles the layered macOS icon into `Assets.car`. Release builds require both. After changing `apps/desktop/packaging/icon.svg`, run `make web-install` once for the image tools and `make macos-icon` to regenerate the owl layer and the legacy icon.

| During development                              | Command                                                    |
|-------------------------------------------------|------------------------------------------------------------|
| The API without Wails, for a browser            | `make preview` (opens on `http://127.0.0.1:7421`)          |
| Preview with demo projects                      | `cd apps/desktop && go run ./cmd/preview -fixture demo` |
| TypeScript types from Go models                 | `make types`                                               |
| Remove build output                             | `make clean`                                               |

## Local testing

Start with the smallest check that covers the change. Run one command at a time from the repository root.

| Scope | Command |
|---|---|
| Preview a selection without running it | `make check AREA=projectless PLAN=1` |
| Unit tests and a browser scenario for an area | `make check AREA=projectless` |
| One Vitest file | `make test-ui FILE=src/shared/router/hash-router.test.ts` |
| One Go package or selected tests | `make test-go PKG=internal/model TESTS="TestThemeBackgroundFollowsMode TestThemeBackgroundsMatchTokens"` |
| One browser scenario | `make smoke SPEC=projectless-chats BROWSER=webkit` |
| Test selection and cache logic | `make test-runner` |

Choose `projectless`, `sidebar`, `inbox`, `chat`, `settings`, `jira`, `gitlab`, `github`, `editor`, `git` or `terminal`. Combine related areas with `AREA="projectless sidebar"`. The runner removes duplicates. You can also list multiple files in `FILE` or scenario names in `SPEC`. Omit `TESTS` to run a whole package. Unknown selections fail before a broad run can start. Append `PLAN=1` to any test target to inspect the plan.

For browser tests, install the root test dependencies and the browsers you use once.

```bash
npm ci --workspaces=false
npx playwright install chromium webkit
```

The local runner uses a lower process priority, one Vitest worker and one Go package at a time with `GOMAXPROCS` capped at 2. A second local run in the same checkout stops before starting workers. Press Ctrl+C to stop the active run. CI keeps its existing concurrency settings.

Browser scenarios run sequentially with separate temporary state. They share the preview build and reuse the frontend under `apps/desktop/build/test-cache` until the build inputs change. Use `FRESH=1` to rebuild the frontend. The default browser is Chromium. Use `BROWSER=webkit` for scenarios supporting WebKit and `SHOTS=/path/to/output` to keep screenshots from scenarios that support them.

Before committing, run `make test` for the runner tests, style checks, all Vitest files, TypeScript, the Vite build and all Go packages with the race detector on macOS. Run `make smoke-all` separately for all functional browser scenarios. The Windows native test and performance checks have their own commands.

## Windows preview

Native Windows acceptance is still pending. Use an isolated test account and a disposable project for initial testing. Windows builds require the WebView2 Runtime. Install Git for Windows for Git operations and trusted Bash hooks. A local agent can be selected by its full executable path under **Settings → Providers**. Standard npm launchers require Node.js.

From the repository root in PowerShell, with Go and Node.js installed, run the following commands.

```powershell
./scripts/windows.ps1 -Action build
./scripts/windows.ps1 -Action test
```

The build produces `soviff-desktop.exe` and `soviff.exe` under `apps/desktop/build/windows-amd64` or `apps/desktop/build/windows-arm64`. Keep both files together. Use `-Action dev` for Vite, `-Action types` to regenerate frontend types or `-Action installer -Version 0.1.0-test` for NSIS and the portable ZIP. The installer action requires `makensis` on PATH. Set `SOVIFF_SYSTEM_FRAME=1` before launch to force a standard Windows title bar.

Install test dependencies with `npm ci --workspaces=false` and `npx playwright install chromium`. Run `node tests/windows-platform-smoke.cjs` for the browser checks. Run `node tests/windows-native-smoke.cjs apps/desktop/build/windows-amd64/soviff-desktop.exe` on a disposable interactive Windows desktop, substituting the ARM64 folder when appropriate. The native test launches a separate WebView2 profile and uses a local test agent.

## Performance checks

Run `make test-perf` on macOS with Git, SQLite, WebKit and Chromium installed when measuring performance. The test creates a temporary profile, 30 projects, a checkout with 50,000 tracked and 10,000 untracked files, and a chat with 20,000 messages. It prints one JSON record per measurement. Times are in milliseconds. Heap and resident memory are in MiB.

The navigation check measures tab selection and content readiness separately for chats, projects, files and diffs. It checks for duplicate reads, unwanted history pages, stale project selection and lost external edits. Run it alone with `make smoke SPEC=navigation-performance PERF_STRICT=1`. Both checks use isolated previews.

For a longer check, run the following command.

```bash
make smoke SPEC=performance PERF_RUNS=30 PERF_CYCLES=100 PERF_SOAK_SECONDS=3600 PERF_STRICT=1
```

The startup measurements use fresh browser contexts and an already running preview server. The first screen is ready when the welcome content appears or the chat field receives focus and accepts typing. The memory check uses Chromium garbage collection and samples the Go preview process separately. During a soak, the test simulates stream disconnects and checks which chats reload. Strict timing checks are intended for a dedicated benchmark machine.

## Project layout

```text
apps/desktop/
  main.go                 Window, native menus, dialogs and notifications
  cmd/soviff/             The soviff CLI that agents use for orchestration
  cmd/preview/            The same API over HTTP, for the browser and smoke tests
  cmd/fakeagent/          A scripted agent for tests
  internal/api/           HTTP API, events, Git operations, chat harness and workspaces
  internal/provider/      Codex, Claude Code and Antigravity adapters
  internal/orchestration/ Coordinator, tasks, workers and mailbox
  internal/store/         SQLite storage and the event bus
  frontend/src/           React 19, TypeScript and Tailwind v4
tests/                    Browser smoke tests
```

App data lives in `~/Library/Application Support/Soviff/`.

## Release artwork

| Artwork | Command |
|---|---|
| DMG background and Windows setup window | `node scripts/gen-installer-assets.mjs` |
| README banner and social preview | `node scripts/gen-github-assets.mjs` |
| Notification sounds (needs `ffmpeg`) | `node scripts/gen-notification-sounds.mjs` |

Run `npm install` in the repository root first.
