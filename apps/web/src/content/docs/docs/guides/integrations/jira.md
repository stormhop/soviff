---
title: "Jira"
description: "Use boards and sprints, edit issues and start chats from them."
---

## Connect

Open the page of your [space](/docs/guides/workspaces/organize/#spaces) in **Settings → Spaces** and choose **Connect** beside **Jira**.

| Jira | Sign in with |
| --- | --- |
| Cloud | Site address and an API token. A scoped token needs `read:jira-work`, `write:jira-work` and `read:jira-user` |
| Server or Data Center | Base URL and a personal access token, or a username and password |

A space uses one Jira account. Connect another site, or another user on the same server, in a different space. An account you already connected can be used in several spaces without entering the token again.

## Boards and lists

![Jira board with five issues](../../../../../assets/screenshots/jira-board.png)

Open **Jira** in the sidebar. On **Board**, choose a board at the top. On **List**, choose a project or all projects. Soviff remembers both choices separately. Without a board, issues are grouped by status. Filter by assignee, status or blocked issues, or search with JQL by typing `jql:` first. Save filters you use often. Your Jira favourites are there too.

In **List**, subtasks sit under their parent issue. Use the arrow beside the key to show or hide them. Without a search or filter, an expanded issue shows all of its subtasks, including those assigned to other people.

Drag a card to change its status. Soviff follows your workflow and asks for required fields. On boards with ranking you can also change the order.

Cards show the summary first. The issue type and key are at the bottom, next to the priority, estimate and assignee. Hover a card or focus it with the keyboard to start a chat or log time.

## Issues

Select a card to keep the board in view. Click the issue key to open the full page. Use the pencil in the panel or **Edit** on the full page to find a field by name or key. Your Jira permissions and the issue workflow determine what you can change. Some lists only allow adding or removing values. Check the rich formatting warning before replacing a formatted description.

Double-click the description in the preview or full issue, or choose its pencil button. Use the toolbar to format text, lists, quotes, code and links. **Preview** shows the result. Choose **Save** or press `⌘Enter` on macOS or `Ctrl+Enter` on Windows. Press `Esc` to cancel. A failed save keeps the draft open. If someone else changed the description, copy your draft before reopening the editor.

On the full page, collapse sections to keep the information you need beside the discussion. Select the assignee or priority to edit it directly.

Open an image under **Jira attachments** to see it at a larger size. Use **Retry attachment** if loading fails. Image previews are limited to 10 MiB. Open the original issue in Jira for other files.

## Connect the issue to a workspace

**Start chat** lets you choose a workspace in the current space, an agent and the issue content to include. **Open beside** prepares a draft in the main window. You can also return to a linked chat from the issue.

Use the issue key in a branch name to connect a local review. Select **MR** on the issue to search [GitLab merge requests](/docs/guides/integrations/github-gitlab/) for the key in titles and descriptions across all roles and states.

## Events

New comments, status changes and assignments made by other people in issues you own, reported or watch appear in **Activity inbox**. Turn them off with **Show events in Activity inbox** on the page of the space.
