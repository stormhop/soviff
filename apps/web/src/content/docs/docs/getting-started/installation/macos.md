---
title: "macOS"
description: "Install Soviff from the disk image or build it from source."
---

Download the `.dmg` from the [releases page](https://github.com/stormhop/soviff/releases/latest), open it and drag Soviff to **Applications**.

The rest of this page builds the app from source. Soviff is written in Go and uses the system WebKit, so the build needs Go, Node.js and Apple's command line tools.

## Prerequisites

| Tool | Version | Why |
| --- | --- | --- |
| macOS | 15 Sequoia or later | The app targets this version |
| Go | 1.26.11 or later | Builds the app, pinned in `go.work` |
| Node.js | 22.12 or later | Builds the interface |
| Xcode Command Line Tools | Any current version | `git`, `codesign` and the compiler |
| `gh`, `glab` | Optional | Sign in to GitHub and GitLab without a token |
| `rg` | Optional | Search file contents in the Files panel |

If the command line tools are missing, install them first:

```bash
xcode-select --install
```

## Build and launch

```bash
git clone https://github.com/stormhop/soviff
cd soviff
make build
make run
```

The app is written to `apps/desktop/build/bin/Soviff.app` and signed ad hoc for your computer. Drag it to **Applications** if you want to keep it there.

## Update your build

If you built Soviff yourself, quit it, pull the latest code and build again:

```bash
git pull
make build
make run
```

Chats, settings and worktrees live outside the app bundle, so a rebuild keeps them. See [where your data lives](/privacy/#where-your-data-lives).

## Next steps

- [Install and sign in to agents](/docs/getting-started/installation/agents/)
- [Open your first workspace](/docs/getting-started/first-workspace/)
