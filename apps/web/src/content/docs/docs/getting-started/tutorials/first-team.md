---
title: "Build and review with a team"
description: "Save a coordinator, a worker and a reviewer, and get a change that has already been checked."
---

A single agent reviews its own work poorly. In a team, one agent plans, another writes the code and a third checks it, possibly from another provider.

## 1. Turn on orchestration

Go to **Settings → Orchestration → General** and turn on **Agent orchestration**.

## 2. Create the team

Open **Teams → Create team**.

![Team editor with roles, models and execution options](../../../../../assets/screenshots/settings-team.png)

1. Name it `Development`.
2. Choose a provider and a model for **Coordinator** and **Implementation**.
3. Turn on **Require review** and choose a model for the reviewer. A different provider gives you a second opinion.
4. Leave **Separate worktrees** and **Read-only research** off for now, and create the team.

## 3. Try it on something harmless

On Home, click **Teams**, pick `Development` and send:

> Ask the implementation worker to read README.md and find two ways to start this project. Check its evidence and summarize the result. Do not edit any files.

The first message shows **Preparing team…** while Soviff checks the providers. If a check fails, open **Details**, fix the cause and choose **Retry**.

## 4. Give it real work

Describe the result you want, not the steps:

> Add paging to the search API. Keep the public function names. Cover the first page, the last page and a negative page number with tests.

The coordinator splits this into tasks. The panel above the message field shows who does what, which tasks wait and which need you. After the review, select **Review passed** to read the findings.

If the reviewer asks for changes, choose **Send back for fixes**. The same worker gets the findings, and the new result is reviewed again.

## Next steps

- [Choose when reviews happen](/docs/guides/orchestration/reviews/)
- [Use several workers at once](/docs/guides/orchestration/parallel-work/)
- [What to do when a task stops](/docs/guides/orchestration/recovery/)
