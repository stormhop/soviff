---
title: "Jira"
description: "Use boards and sprints, edit issues and start workspaces from them."
---

## Connect

Choose **Connect Jira** in **Settings → Integrations**.

| Jira | Sign in with |
| --- | --- |
| Cloud | Site address and an API token. A scoped token needs `read:jira-work`, `write:jira-work` and `read:jira-user` |
| Server or Data Center | Base URL and a personal access token, or a username and password |

You can connect several sites, and several users on one server.

## Boards and lists

![Jira board with five issues](../../../../../assets/screenshots/jira-board.png)

Choose a project, board and sprint. Filter by assignee, status or blocked issues, or search with JQL by typing `jql:` first. Save filters you use often. Your Jira favourites are there too.

Drag a card to change its status. Soviff follows your workflow and asks for required fields. On boards with ranking you can also change the order.

## Issues

Open an issue to edit its title, description, labels, priority and assignee, or add a comment. **Edit all fields** opens the rest, including custom fields. From the menu you can copy the key, the link, a branch name or a ready prompt for an agent.

A key in a branch name or in a pull request links the review to the issue.
