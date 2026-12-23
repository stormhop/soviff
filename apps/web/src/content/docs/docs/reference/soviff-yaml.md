---
title: "soviff.yaml"
description: "Every key of the file that prepares and cleans up worktrees."
---

Put `soviff.yaml` in the root of the repository. All keys are optional. For an introduction, see [Setup scripts and shared files](/docs/guides/workspaces/setup/).

```yaml
scripts:
  setup: |
    npm ci
    npm run db:migrate
  archive: npm run db:drop

setupAgentStartupPolicy: wait-for-setup

defaultTabs:
  - title: Dev server
    command: npm run dev
    color: "#2f9e78"

worktree:
  sharedDirectories:
    - .cache/models

issueCommand: ./scripts/fetch-issue.sh "{{artifact_url}}"
```

## scripts

| Key | Type | When it runs |
| --- | --- | --- |
| `scripts.setup` | String | After the worktree is created |
| `scripts.archive` | String | Before the worktree is archived or deleted |

:::caution
Each script is one string. Use `|` for several lines. A YAML list is ignored.
:::

## setupAgentStartupPolicy

| Value | The agent starts |
| --- | --- |
| `start-immediately` | Right away. This is the default |
| `wait-for-setup` | When the setup script is done |

## defaultTabs

Terminals to open in a new workspace. Each has an optional `title`, `command` and `color`, written as `#rgb` or `#rrggbb`. If the workspace starts with an agent, the first tab does not run its command.

## worktree.sharedDirectories

Folders to link from the main checkout, up to 100. They must exist there and be ignored by Git.

## issueCommand

Runs after `setup` in a workspace created from an issue or a review. `{{artifact_url}}` is replaced with its URL.

## Limits and trust

- The file can be up to 256 KiB and must contain one YAML document. Duplicate keys are an error.
- Commands run only after you approve them, and again after any change to them.
- Project settings can [replace or extend the scripts](/docs/reference/settings/project/#command-source).

## .worktreeinclude

A list of ignored files to copy, one path per line. Lines that start with `#` or `!` and lines with `*` or `?` are skipped. Soviff reads up to 1,000 paths and copies up to 50,000 files or 2 GiB. What does not fit is reported as a warning.
