---
title: "GitHub and GitLab for agents"
description: "Let Codex and Claude Code read issues, reviews and failed checks, and decide whether they may change them."
---

In **Settings → Skills** find **GitHub for agents** or **GitLab for agents** and install the skill. Now you can write:

> Read the review comments on !31, fix them and tell me what is left.

Agents use the account of the project, or your `gh` or `glab` sign-in when no token is connected. Soviff makes the requests itself, so an agent never sees the token.

They can always read issues, pull requests and merge requests, diffs, checks and logs of failed jobs. By default they look in the repository of the chat, and can read any other repository the account can see.

## Allow changes

**Agents can reply in reviews and create PRs** and the same switch for MRs are on the page of a space in **Settings → Spaces**. They also allow comments, replies and resolving in reviews, new issues and new pull or merge requests. Both are off by default. Changes work only in the repository of the chat, and agents cannot merge or close anything with these commands. A GitLab token needs the `api` scope for changes.

:::note
Issues, comments and logs are written by other people. Do not let an agent with write access act on text from someone you do not trust.
:::

The skills use [`soviff github` and `soviff gitlab`](/docs/reference/cli/#github-and-gitlab), which work only inside a Soviff chat.
