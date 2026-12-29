---
title: "Terminal"
description: "Run your own commands next to the agents, and keep them running after you close the window."
---

![Terminal tab with Git status and log](../../../../../assets/screenshots/terminal.png)

Choose **Terminal** in the **+** menu of the tab bar. It opens in the folder of the workspace.

Terminals run in a separate process. They keep working when you close the window or restart the app. To end them all, choose **Quit Completely** in the menu bar icon.

## Quick Commands

Save commands you type often. A command belongs to one project or to all of them. It can go to the terminal or to a chat as a prompt, with or without pressing Enter.

Terminals that should open in every new workspace go to [`defaultTabs`](/docs/reference/soviff-yaml/#defaulttabs).

## Shortcuts in the terminal

By default Soviff handles its shortcuts first. If you use Vim, tmux or a shell with its own bindings, set **Shortcuts in terminal** to **Terminal first** in **Settings → Keyboard shortcuts**.

## Appearance

**Settings → Terminal** controls the shell, fonts, cursor, colors, copy on select and the number of saved lines.

Under **Appearance**, select **Import Ghostty config** to copy colors into the active light or dark theme. Soviff reads named themes from your Ghostty themes folder and the installed macOS app. Colors set in the config take priority. If the config also specifies a font or cursor style, you can choose to import those settings for all terminals. Open tabs update immediately.
