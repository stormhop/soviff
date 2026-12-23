---
title: "Create a team"
description: "Turn on orchestration, choose models for each role and start a chat with the team."
---

## Before you start

Install and sign in to the agents you want to use in **Settings → Providers**. Then turn on **Agent orchestration** in **Settings → Orchestration → General**.

![Orchestration settings with worker limits and permissions](../../../../../assets/screenshots/settings-orchestration.png)

## Create it

Open **Teams → Create team** and fill in the roles.

![Team editor](../../../../../assets/screenshots/settings-team.png)

If the implementation model supports it, **High · Max for complex tasks** uses High for ordinary work and lets the coordinator ask for Max on a hard task.

## Start a chat

On Home or in an empty chat, click **Teams**, pick a team and write the task. The default team is first in the list.

The first message saves a copy of the roles for that chat. Editing the team later changes only new chats. Use **New chat with this team** to start with the current version.

If a check fails while the team is being prepared, open **Details**, then choose **Retry** or **Edit message**. Your attachments are kept.

## Permissions

Workers use the permission mode of their coordinator while **Workers inherit permissions** is on. The coordinator must be allowed to run the `soviff` command. **Let coordinators approve worker permission prompts** is off by default, so those requests come to you.
