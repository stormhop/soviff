---
title: "Install and sign in to agents"
description: "Set up Codex, Claude Code or Antigravity, and let Soviff install any that are missing."
---

Soviff runs the agent CLIs on your computer. You need at least one of them, with an account that can use it.

| Agent | Command | Sign in with |
| --- | --- | --- |
| [Codex](https://github.com/openai/codex) | `codex` | Your Codex login |
| [Claude Code](https://docs.anthropic.com/en/docs/claude-code) | `claude` | Your Claude login |
| Antigravity | `agy` | Google, Gemini Enterprise, a Gemini API key or Google Agent Platform |

## During first-run setup

The first launch opens a six-step setup: theme and language, agents and permissions, notifications, integrations, MCP servers, and your first project.

![First-run setup with a choice of light, dark or system theme](../../../../../assets/screenshots/onboarding.png)

The agents step shows what is installed. Click **Install** next to a missing agent and Soviff downloads its own copy, with progress and a cancel button. Then click **Sign in**.

The MCP servers step lists servers from the agents and editors you already use. Choose **Add** or **Add all** to use them in every Soviff agent.

You can choose **Set up later** at any point and come back to the checklist in Settings.

## Later, from Settings

Open **Settings → Providers** and pick an agent. The page shows its version, accounts, known limits and launch options.

![Providers in Settings with Codex, Claude and Antigravity](../../../../../assets/screenshots/settings-providers.png)

- An agent you installed yourself keeps its own login. Soviff uses it as **System default**.
- A copy installed by Soviff lives in `~/Library/Application Support/Soviff/agent-runtimes/` and can be updated or removed from the same page.
- If an agent is installed outside `PATH`, enter the full path to it under **Command** in its launch options.

## See also

- [Accounts and sign-in](/docs/guides/providers/accounts/)
- [Agent problems and fixes](/docs/troubleshooting/agents/)
