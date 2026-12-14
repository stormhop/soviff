---
title: Build from source
description: Install prerequisites and build Soviff locally on macOS 15+.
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

## Run tests

```bash
make test
```

Runs `go test -race ./...`, frontend style checks, Vitest, TypeScript checks and the production Vite bundle.
