---
title: soviff.yaml format
description: Configure per-repository workspace setup hooks, archive scripts and shared files.
---

Place a `soviff.yaml` file in the root of your repository to automate worktree setup and teardown.

## Example configuration

```yaml
setup:
  - cp ../.env.local .env.local
  - npm ci --prefer-offline
archive:
  - rm -rf tmp/cache
```

## Trust and logs

- Before running `setup` or `archive` commands for a repository the first time (or after the file changes), Soviff asks you to review and trust `soviff.yaml`.
- Hook execution logs are saved per workspace under `~/Library/Application Support/Soviff/setup-logs/`.

## `.worktreeinclude`

Create a `.worktreeinclude` file in the repository root listing gitignored files or globs (such as `.env.local` or local certificates) that should be copied into every newly created worktree.
