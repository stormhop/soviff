---
title: "Agents"
description: "Providers, chat behavior, orchestration and MCP servers."
---

## Providers

| Setting | Default | Notes |
| --- | --- | --- |
| Agent permissions | Full access | For new chats. See [Approvals](/docs/guides/chat/approvals/) |
| Agent rules | None | [Block commands and files](/docs/guides/chat/agent-rules/) |
| Trust the folder when Soviff starts an agent | On | Turn off to let agents ask about new folders |
| Check for agent CLI updates | On | |
| Retry transient errors | On | |
| Cache timer | Off | Counts down how long Claude's prompt cache lasts |

## Chat

| Setting | Default | Notes |
| --- | --- | --- |
| Chat width | Comfortable | Or wide, or full |
| Generated chat titles | On | |
| Queue follow-ups | On | [Queue and steer](/docs/guides/chat/queue/) |
| Send with Command or Ctrl + Enter | Off | |
| Continue when a usage limit resets | On | |
| Next message suggestions | On | Each one is an extra request |
| Undo agent turns | On | Saves a snapshot around each turn |

## Orchestration

| Setting | Default | Notes |
| --- | --- | --- |
| Agent orchestration | Off | Needed for [teams](/docs/guides/orchestration/) |
| Maximum parallel workers | 4 | For the whole app |
| Maximum nested worker depth | 4 | 1 lets only the coordinator start workers |
| Auto-close finished workers | On | After two idle minutes |
| Workers inherit permissions | On | |
| Let coordinators approve worker permission prompts | Off | |

## MCP servers

See [Skills and MCP servers](/docs/guides/skills-and-mcp/#mcp-servers).
