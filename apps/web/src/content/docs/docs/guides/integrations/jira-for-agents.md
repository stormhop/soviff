---
title: "Jira for agents"
description: "Let Codex and Claude Code read issues, and decide whether they may change them."
---

In **Settings → Skills** find **Jira for agents** and choose **Install Jira skill**. Now you can write:

> Read HAR-42 and implement it. Ask me if the acceptance criteria are unclear.

Agents use the Jira account of the space their project belongs to and can always list and read issues.

## Allow changes

**Agents can change issues** on the page of a space in **Settings → Spaces** also allows comments, status changes and new issues. It is off by default. The agent is told to make a change only when you ask for it.

:::note
Issue text is written by other people. Do not let an agent with write access act on issues from someone you do not trust.
:::

The skill uses [`soviff jira`](/docs/reference/cli/#jira), which works only inside a Soviff chat.
