---
title: "Agent rules"
description: "Block commands and files for every agent, in every mode, including Full access."
---

A rule stops an agent before it runs a command or edits a file. Rules apply in every permission mode, so you can leave an agent in **Full access** and still keep it away from `git push`.

![Agent rules that block git push and changes to .env](../../../../../assets/screenshots/settings-agent-rules.png)

## Add a rule

1. Open **Settings → Providers** and find **Agent rules**.
2. Choose **Command** or **File or folder**.
3. Type the pattern.
4. Choose **All projects** or one project, and click **Add rule**.

## Patterns

| Pattern | Type | Blocks |
| --- | --- | --- |
| `git push` | Command | `git push`, `git push origin main` and the same command inside a chain |
| `npm publish*` | Command | Anything that starts with `npm publish` |
| `.env` | File | Changes to `.env` |
| `migrations/**` | File | Changes anywhere under `migrations` |

`*` matches any text and `**` matches nested folders. Patterns cannot contain commas or parentheses.

## What rules do not cover

- File rules cover edits made with the agent's own tools. A script or a shell command can still change the file.
- Codex runs commands it considers read-only without asking Soviff, so a rule does not see them.
- If an agent does not name the files it wants to change, Soviff asks you.

Treat rules as a guard against mistakes, not as a sandbox. Keep production credentials out of reach of any agent.
