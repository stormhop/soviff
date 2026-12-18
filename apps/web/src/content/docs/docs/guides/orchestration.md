---
title: Teams and orchestration
description: Save a team, delegate work in a project chat and check the results before accepting changes.
---

A team is a saved set of roles for project chats. You talk to the coordinator. It can ask a question, answer directly or delegate a task. In a shared workspace the same implementation chat can handle multiple stages of a run.

## Create your first team

1. Under **Settings → Providers**, install the agents you want to use, sign in and check the active accounts. Available models depend on the provider and account.
2. Go to **Settings → Orchestration → General** and enable **Agent orchestration**. For a first run, leave coordinator approvals off and use **Ask for approval** in the chat.
3. Open **Teams → Create team**. Give the team a unique name. Pick the provider, model and optional reasoning effort for **Coordinator** and **Implementation**. You can use different models from the same provider.
4. Start with one parallel worker and leave **Separate worktrees** off. Save the team.
5. On Home select the project and branch, or open a new chat in the workspace. Select **Teams** in the composer, pick the team and send a task.

Your first message appears immediately with **Preparing team…** while Soviff checks the providers. If a check fails, open **Details** to see the cause. Choose **Retry** to send the same message after fixing the issue or **Edit message** to return to the draft with its attachments. Soviff saves the team assignment only after the checks pass.

Try this in a project with a README.

> Ask the implementation worker to read README.md and identify two ways to start this project. Check its evidence and summarize the result. Do not edit any files.

Open **Workers → Worker details** to inspect the assignment, workspace, task and dispatch IDs, model and report. **Confirmed by provider** shows the reported model when available. A provider can accept a request without confirming which model it used. Open the worker chat to see its messages and answer pending questions.

## Reuse a team

The first message saves a copy of the roles for that chat. Editing a team affects future chats. Use **New chat with this team** for the current template. If the template was deleted, you can make a copy from the saved composition. A team stores role choices locally. Accounts and access permissions remain under provider and project settings.

The default team is listed first in the picker. Regular chats keep their existing provider. For a one-off assignment, use `/soviff-orchestration` in a regular chat and name the agent you want. Team chats receive instructions from the bundled CLI automatically. The coordinator needs permission to run the bundled CLI. Workers and reviewers can submit their reports directly in their final replies.

## Require a review

Enable **Require review** to select a separate reviewer. Reviews use the reviewer's provider quota. Reviewers receive instructions to inspect the result without editing files. They use the provider’s approval mode unless you enable **Read-only research**.

For a shared implementation workspace, choose **Review timing**. With **After each task**, dependent work waits for approval. With **At the end**, dependent tasks can proceed once their prerequisites succeed. One reviewer checks the integrated feature, the original requirements and the reported checks. Separate worktrees and research-only teams use per-task reviews.

The coordinator receives one request to summarize the work after all assigned tasks and required reviews succeed. The workers panel collapses when work is complete. Select **Review passed** to see the findings for each task. Use **Open review** to read the full conversation.

If the reviewer requests changes, read the findings and select **Send back for fixes** to return them to the original worker. The new result needs a fresh review. A failed or interrupted review cannot approve an implementation.

## Parallel work

For a feature in a single working tree, keep **Separate worktrees** off. With at least two slots and a Codex implementation model, the coordinator can assign read-only research alongside the writer. Researchers can inspect work in progress. Their findings are available to the writer and in the combined report. Only one writer edits the workspace at a time.

If the implementation model supports both levels, **High · Max for complex tasks** uses High for ordinary work and lets the coordinator request Max for a difficult assignment. Selecting a fixed effort keeps it fixed.

The coordinator can assign a single verification plan to the last implementation task with `--checks`. Workers should run focused checks and reuse valid evidence. They can repeat tests when changes invalidate earlier results or project policy requires it.

Open **Workers → Run statistics** to see how long the coordinator took to start work and how much time workers spent active or queued. Average concurrency counts workers during busy periods. Queue durations can overlap. Token counts cover completed turns, including retries, and cached tokens are part of the input count.

Enable **Read-only research** to let multiple Codex workers and reviewers inspect the same local folder at the same time. Set the worker limit to at least two. The coordinator can use another provider and keeps its own permissions. The workers use the read-only sandbox without permission escalation. Network access may be restricted, so include local copies of any evidence they need. Choose a new chat after changing the template.

The team limit applies to a single run. The app-wide limit applies across all chats. Tasks wait for dependencies, a free worker or access to the workspace. Changes to a shared checkout run one at a time. Choose **Separate worktrees** in a Git project to let workers edit different branches at the same time. New worktrees start from a Git revision and do not automatically include uncommitted changes. Check the selected base and any project setup scripts first.

Use **Changes by branch** to inspect each workspace. Decide which changes to commit and merge. Ordinary folders use the current workspace.

## If a task stops

- Open the failed implementation chat and choose **Clarify task** before typing a new instruction. The next plain-text message starts a new attempt on the same task. Ordinary messages stay in that chat. A provider refusal remains in history. If the task is still blocked, leave it stopped.
- In a shared workspace, if a later completed task covers the remaining work, choose **Link replacement** in the team panel. Read its report and confirm the replacement. Pending tasks follow the new dependency. Matching queued stages are retired and the failed attempt is kept in history. A replacement must belong to this run and meet its review requirements.
- Worker permissions appear above the task list. Check the command before choosing **Allow** or **Deny**. Use **Next request** to switch between requests. **Not now** defers a decision without granting permission.
- Check **Settings → Providers** if a model, account or executable is unavailable. The app does not silently substitute another model.
- If the connection is lost, inspect the worker's chat and files before retrying. The previous process might still be running.
- **Stop response** interrupts the coordinator’s current reply. **Stop team** cancels queued assignments and requests that active workers stop. Check their final states. Existing edits and worktrees are kept.
- With auto-close enabled, completed worker chats close after two idle minutes. Choose **Keep open** in the worker menu to keep a tab available.

You can also open the **Agent dashboard** to inspect pending approvals and questions across projects.
