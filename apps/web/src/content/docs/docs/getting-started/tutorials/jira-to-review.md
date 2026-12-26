---
title: "Take a Jira issue to review"
description: "Start a workspace from an issue, make the change, open a pull request and answer the review."
---

You will go from a card on the board to a pull request, and back to the review comments, in one window.

You need [Jira](/docs/guides/integrations/jira/) and [GitHub or GitLab](/docs/guides/integrations/github-gitlab/) connected to your space in **Settings → Spaces**.

## 1. Pick an issue

Open **Jira** from the sidebar. Choose a project or a board, and narrow the list to the current sprint or to yourself.

![Jira board with columns To do, In progress and Done](../../../../../assets/screenshots/jira-board.png)

## 2. Start a workspace

Open the issue and start a workspace from it. The issue key becomes the name, and the workspace stays linked to the issue. You can also press `⌘N` and paste the issue URL into the name field.

Choose **Start chat**, select the workspace and check the issue details you want to share. **Open beside** keeps the issue visible while you edit the draft and send it. With [Jira for agents](/docs/guides/integrations/jira-for-agents/) turned on, an agent can also read the issue by its key.

## 3. Open a review

Review and commit the change, then create the pull request or merge request from the **Git** menu. Soviff pushes the branch first if it has to. **Settings → Git** has defaults for drafts and pull request templates.

## 4. Answer the review

For GitLab, open **MR** on the Jira issue to find merge requests that mention its key. You can also open **GitLab** in the sidebar and choose **Created by me**.

1. Open a discussion in **Overview** and click the file name to see the line.
2. Choose **Ask agent** on a discussion or **Analyze with agent** on a failed job to put the context in a draft.
3. Review the fix in your workspace and push the change. Check the pipeline for the new revision, then reply and resolve the thread.

For GitHub, open the pull request from **GitHub** in the sidebar.

Back on the board, drag the card to the next column. If the transition needs fields, Soviff asks for them.
