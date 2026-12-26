---
title: "Skills and MCP servers"
description: "Give agents reusable instructions and connect them to other tools."
---

## Skills

A skill is a folder with a `SKILL.md` file that an agent loads when a task needs it. **Settings → Agents → Skills** lists the skills of Codex, Claude Code and Antigravity from your home folder, your projects and installed plugins.

![Skills settings with three personal skills](../../../../assets/screenshots/skills.png)

- **New skill** creates one for several agents at once. Describe when to use it in one clear sentence, because the agent reads that line to decide.
- **Install from link** installs skills from a GitHub or GitLab repository. You pick which ones.
- Select a skill to read or edit it. Deleted skills go to the Trash. Skills from plugins and built-in skills are read-only.

:::caution
Agents follow the instructions and scripts in a skill. Install skills only from authors you trust.
:::

To use a skill, describe a task it fits or pick it from the `/` menu in a chat. **Manage skills** at the end of that menu opens the list.

## MCP servers

[MCP](https://modelcontextprotocol.io/) servers give agents extra tools, such as a database or a browser.

**Settings → MCP servers** lists the servers it finds in Codex, Claude Code, Antigravity, Gemini CLI, Cursor, Windsurf, Claude Desktop, VS Code and your projects. Click **Add** and the server works in every agent in Soviff. Its environment variables and headers are copied with it, and the original configuration does not change.

To add a server by hand:

1. Click **Add server** and enter a name.
2. For a local server, enter its command, arguments one per line, and environment variables as `KEY=value`. For a remote one, choose **HTTP** or **SSE** and enter its address and headers.

**Check connection** starts the server and shows its tools. Use `${NAME}` in a value to read it from your environment instead of saving it. If a remote server asks for sign-in, add an authorization header.

Changes apply to new sessions. Type `/mcp` in a chat to see its servers. Servers from a project's own configuration files are listed in the [project settings](/docs/reference/settings/project/).
