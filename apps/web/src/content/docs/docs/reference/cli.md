---
title: "soviff CLI"
description: "The command agents use for orchestration, worktrees, GitHub, GitLab and Jira."
---

The app includes a `soviff` command. Agents in Soviff chats find it on their own. To use it in your shell, install it in **Settings → General → Soviff CLI**.

```bash
soviff --help
soviff orchestration worker-start --help
```

Add `--json` for output that scripts can read. The command talks to the running app, so Soviff must be open.

## Commands

| Group | Commands |
| --- | --- |
| `soviff status` | Check the connection to the app |
| `soviff worktree` | `current`, `list`, `ps`, `show`, `create`, `set`, `rm` |
| `soviff orchestration` | Runs, tasks, workers, messages and decisions |
| `soviff jira` | `list`, `show`, `transitions`, `comment`, `move`, `create` |
| `soviff github` | `issue-list`, `issue-show`, `issue-create`, `issue-comment`, `pr-list`, `pr-show`, `pr-diff`, `pr-create`, `pr-comment`, `pr-reply`, `pr-resolve`, `job-log` |
| `soviff gitlab` | The same commands, with `mr` instead of `pr` |
| `soviff skills get` | Print the `orchestration`, `jira`, `github` or `gitlab` guide for agents |

## Orchestration

| Task | Commands |
| --- | --- |
| Runs | `run-create`, `run-show` |
| Tasks | `task-create`, `task-list`, `task-update` |
| Workers | `worker-start`, `worker-list`, `worker-show`, `worker-read`, `worker-stop`, `worker-release`, `worker-keep-open`, `worker-abandon` |
| Messages | `send`, `ask`, `reply`, `check`, `inbox` |
| Decisions | `gate-create`, `gate-resolve`, `approve`, `deny` |

Long texts can come from a file: `--spec-file` and `--body-file`.

## GitHub and GitLab

These work only inside a Soviff chat and use the GitHub or GitLab account of its project.

```bash
soviff github pr-list --filter review
soviff github pr-show --number 31
soviff gitlab issue-list --repo all
soviff gitlab job-log --id 918273
```

`--filter` takes `assigned`, `author`, `all`, and `review` for pull and merge requests. `--state` takes `open`, `closed`, `all` and `merged`. Commands that change something return `disabled` until you [allow changes](/docs/guides/integrations/github-gitlab-for-agents/#allow-changes).

## Jira

These work only inside a Soviff chat and use the active Jira account.

```bash
soviff jira list --filter assigned
soviff jira list --project HAR --query "login error" --limit 20
soviff jira show --key HAR-42
```

`--filter` takes `assigned`, `reported`, `all` or `done`. Commands that change an issue return `disabled` until you [allow changes](/docs/guides/integrations/jira-for-agents/#allow-changes).
