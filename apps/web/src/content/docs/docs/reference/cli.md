---
title: "tovvu CLI"
description: "The command agents use for orchestration, worktrees, GitHub, GitLab and Jira."
---

The app includes a `tovvu` command. Agents in Tovvu chats find it on their own. To use it in your shell, install it in **Settings → General → Tovvu CLI**.

```bash
tovvu --help
tovvu orchestration worker-start --help
```

Add `--json` for output that scripts can read. The command talks to the running app, so Tovvu must be open.

## Commands

| Group | Commands |
| --- | --- |
| `tovvu status` | Check the connection to the app |
| `tovvu worktree` | `current`, `list`, `ps`, `show`, `create`, `set`, `rm` |
| `tovvu orchestration` | Runs, tasks, workers, messages and decisions |
| `tovvu jira` | `list`, `show`, `transitions`, `comment`, `move`, `create` |
| `tovvu github` | `issue-list`, `issue-show`, `issue-create`, `issue-comment`, `pr-list`, `pr-show`, `pr-diff`, `pr-create`, `pr-comment`, `pr-reply`, `pr-resolve`, `job-log` |
| `tovvu gitlab` | The same commands, with `mr` instead of `pr` |
| `tovvu skills get` | Print the `orchestration`, `jira`, `github` or `gitlab` guide for agents |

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

These work only inside a Tovvu chat and use the GitHub or GitLab account of its project.

```bash
tovvu github pr-list --filter review
tovvu github pr-show --number 31
tovvu gitlab issue-list --repo all
tovvu gitlab job-log --id 918273
```

`--filter` takes `assigned`, `author`, `all`, and `review` for pull and merge requests. `--state` takes `open`, `closed`, `all` and `merged`. Commands that change something return `disabled` until you [allow changes](/docs/guides/integrations/github-gitlab-for-agents/#allow-changes).

## Jira

These work only inside a Tovvu chat and use the active Jira account.

```bash
tovvu jira list --filter assigned
tovvu jira list --project HAR --query "login error" --limit 20
tovvu jira show --key HAR-42
```

`--filter` takes `assigned`, `reported`, `all` or `done`. Commands that change an issue return `disabled` until you [allow changes](/docs/guides/integrations/jira-for-agents/#allow-changes).
