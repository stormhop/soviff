---
title: "Windows 11 preview"
description: "Build the x64 or ARM64 preview and learn what differs from macOS."
---

:::caution
Native validation on Windows is not finished. Use a separate test account and a project you can afford to lose.
:::

## Prerequisites

- Go 1.26.11 or later and Node.js 22.12 or later
- WebView2 Runtime
- Git for Windows, which also provides the Bash that runs setup and archive scripts

## Build

Run this in PowerShell from the repository root:

```powershell
./scripts/windows.ps1 -Action build
```

The result is in `apps/desktop/build/windows-amd64` or `apps/desktop/build/windows-arm64`. Open `soviff-desktop.exe` and keep `soviff.exe` beside it. Agents use the second file for [orchestration](/docs/guides/orchestration/).

## Differences from macOS

- Shortcuts use `Ctrl` where these docs show `⌘`.
- Integration tokens are protected by Windows instead of the macOS Keychain.
- If an agent is not found, enter the full path to its executable in **Settings → Providers**. Agents installed with npm also need Node.js.
- To force a standard Windows title bar, set `SOVIFF_SYSTEM_FRAME=1` before launch.
