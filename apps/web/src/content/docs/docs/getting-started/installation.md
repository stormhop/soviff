---
title: Build from source
description: Build Soviff on macOS 15+ or test the Windows 11 preview.
---

Soviff runs on **macOS 15 Sequoia** or later and compiles with Go, Node.js and Xcode Command Line Tools.

## Prerequisites

- Go **1.26.11+** (pinned by `toolchain` in `go.work`)
- Node.js **22.12+**
- Xcode Command Line Tools (`git`, `codesign`)
- Optional: `gh` and `glab` for GitHub/GitLab, `rg` for fast search

## Run in development mode

```bash
git clone https://github.com/stormhop/soviff
cd soviff
cd apps/desktop/frontend && npm ci && cd ../../..
make dev
```

`make dev` launches `Soviff Dev.app` with Vite hot reload and background Go rebuilds. Quit with `⌘Q` to apply a newly compiled Go binary.

## Build the production app

```bash
make build
make run
```

This builds `apps/desktop/build/bin/Soviff.app`, signs it ad hoc with `codesign` and launches it.

## Windows 11 preview

The Windows x64 and ARM64 builds are undergoing native validation. Use a disposable project for initial testing. Install Go 1.26.11 or later, Node.js 22.12 or later, the WebView2 Runtime and Git for Windows. Run the following in PowerShell from the repository root.

```powershell
./scripts/windows.ps1 -Action build
```

Open `soviff-desktop.exe` in `apps/desktop/build/windows-amd64` or `apps/desktop/build/windows-arm64`. Keep `soviff.exe` beside it for orchestration. If an agent is missing, choose its executable in **Settings → Providers**. Project setup and archive scripts use Git Bash.

## Run tests

On Windows run `./scripts/windows.ps1 -Action test`. On macOS use the following command.

```bash
make test
```

Runs `go test -race ./...`, frontend style checks, Vitest, TypeScript checks and the production Vite bundle.
