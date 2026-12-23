---
title: "Setup scripts and shared files"
description: "Make a new worktree ready to use, with dependencies, ignored files and terminals."
---

Git does not copy ignored files to a new worktree, so it starts without `node_modules`, `.env.local` or build caches. There are three ways to fix that, and you can combine them.

| Need | Use |
| --- | --- |
| Run commands, such as `npm ci` | `scripts.setup` in `soviff.yaml` |
| Give each worktree its own copy of an ignored file | `.worktreeinclude` |
| Use one ignored folder from every worktree | `worktree.sharedDirectories` in `soviff.yaml` |

## Run commands

```yaml
scripts:
  setup: |
    npm ci
    npm run db:migrate
  archive: npm run db:drop
```

`setup` runs in the new worktree. `archive` runs before the folder is removed. Both get these variables:

| Variable | Value |
| --- | --- |
| `SOVIFF_ROOT_PATH` | The main checkout |
| `SOVIFF_WORKTREE_PATH` | The new worktree |
| `SOVIFF_WORKSPACE_NAME` | The name of its folder |

To hold the agent back until the script is done, add `setupAgentStartupPolicy: wait-for-setup`.

## Trust

The file comes from the repository, so someone else may have written it. Soviff shows the commands and waits for your approval before it runs them. It asks again when they change. The archive script is approved separately.

If you do not want to commit the file, write the scripts in **Project settings → Setup and archive** instead.

## Copy ignored files

Create `.worktreeinclude` in the repository root with one path per line:

```text
.env.local
certs/dev.pem
```

- Paths are exact. Lines with `*` or `?` and lines that start with `!` are skipped.
- Only files that Git ignores are copied.
- A file that already exists in the worktree is not replaced.

## Share a folder

```yaml
worktree:
  sharedDirectories:
    - .cache/models
```

The worktree gets a link to the folder in the main checkout. Changes are visible everywhere, so do not share folders that branches change in different ways.

## If setup fails

The workspace stays, with the log and a **Retry** button. See [Workspaces and setup](/docs/troubleshooting/workspaces/) and the [`soviff.yaml` reference](/docs/reference/soviff-yaml/).
