---
title: "Queue and steer"
description: "Line up the next messages while an agent works, or push one into the current turn."
---

You do not have to wait for the agent. Messages you send during a turn go to a queue and start one by one after it.

![Two queued messages above the message field](../../../../../assets/screenshots/chat-queue.png)

- Drag a message to change the order.
- Edit or remove it before it is sent.
- **Steer** sends it into the current turn, while the agent keeps working. Use it to correct the course.
- Pause the queue, send all messages at once or clear them.

Turn off **Queue follow-ups** in **Settings → Chat** if you do not want a queue.

## When you hit a usage limit

The chat pauses and shows when the limit resets.

![Card with the Claude limit and the time it resets](../../../../../assets/screenshots/chat-limit.png)

With **Continue when a usage limit resets** turned on, which is the default, Soviff picks the work up by itself. You can also [hand the chat off](/docs/guides/chat/history/#hand-off-to-another-agent) to an agent that still has quota.
