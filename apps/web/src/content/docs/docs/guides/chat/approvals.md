---
title: "Approvals and permissions"
description: "Choose what an agent may do on its own and answer its requests, plans and questions."
---

Click the shield in the message field to choose how much the agent may do before it asks you.

![Permission modes in the message field](../../../../../assets/screenshots/permissions.png)

| Mode | The agent |
| --- | --- |
| **Ask for approval** | Asks before edits and commands that are not already allowed |
| **Accept edits** | Edits files on its own and asks for the rest |
| **Approve for me** | Has its requests reviewed automatically and turns to you for the rest |
| **Full access** | Never asks. It can edit any file and use the network |
| **Agent settings** | Follows the permissions you set up in the agent itself |

The list depends on the agent. Codex, for example, has **Approve for me** but no **Accept edits**.

:::caution
New chats start in **Full access**. Change the default under **Agent permissions** in **Settings → Providers**. Existing chats keep their mode.
:::

To forbid something in every mode, including **Full access**, add an [agent rule](/docs/guides/chat/agent-rules/).

## Answer a request

A request appears right above the message field with the exact command or change.

![Request to run npm install with Allow and Deny buttons](../../../../../assets/screenshots/chat-approval.png)

**Allow** lets this one go ahead and **Deny** refuses it. Requests from other chats wait in the sidebar and in **Activity**, where you can answer without opening the chat.

## Answer a question

An agent can offer options. Pick one, type your own answer or skip the question.

![Agent question with three options and a field for your own answer](../../../../../assets/screenshots/chat-question.png)

## Review a plan

When an agent proposes a plan, it stops and waits. **Approve plan** starts the work. **Keep planning** lets you say what to change.

![Proposed plan with Approve plan and Keep planning buttons](../../../../../assets/screenshots/chat-plan.png)
