---
title: "Take a Jira issue to review"
description: "Start a workspace from an issue, make the change, open a pull request and answer the review."
---

You will go from a card on the board to a pull request, and back to the review comments, in one window.

You need [Jira](/docs/guides/integrations/jira/) and [GitHub or GitLab](/docs/guides/integrations/github-gitlab/) connected in **Settings → Integrations**.

## 1. Pick an issue

Open **Tasks** and switch to Jira. Choose a project or a board, and narrow the list to the current sprint or to yourself.

![Jira board in Tasks with columns To do, In progress and Done](../../../../../assets/screenshots/jira-board.png)

## 2. Start a workspace

Open the issue and start a workspace from it. The issue key becomes the name, and the workspace stays linked to the issue. You can also press `⌘N` and paste the issue URL into the name field.

Give the agent the issue text. The issue menu has **Copy prompt**, and with [Jira for agents](/docs/guides/integrations/jira-for-agents/) turned on, an agent can read the issue by its key.

## 3. Open the pull request

Review and commit the change, then create the pull request or merge request from the **Git** menu. Soviff pushes the branch first if it has to. **Settings → Git** has defaults for drafts and pull request templates.

## 4. Answer the review

The request appears in **Tasks** with its discussions, changes and checks.

1. Open **Discussions**. Jump from a comment to its line and back.
2. Choose **Fix in workspace** to prepare the workspace with the comment as context for an agent.
3. Push the fix, reply and resolve the thread.

Back on the board, drag the card to the next column. If the transition needs fields, Soviff asks for them.
