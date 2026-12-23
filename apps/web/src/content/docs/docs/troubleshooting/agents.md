---
title: "Agents and sign-in"
description: "Fix missing CLIs, failed sign-ins, unavailable models and stuck chats."
---

## The agent is not installed, but it works in my terminal

Apps on macOS do not always see the `PATH` of your shell. Run `which codex`, `which claude` or `which agy` in a terminal and enter that path under **Command** in the launch options of the agent, in **Settings → Providers**. Or install Soviff's own copy from the same page.

## The chat says I am not signed in

Click **Sign in** in the chat. If the browser does not open, use the other sign-in methods on the provider page. After signing in through a terminal, choose **Check connection**.

## The model is unavailable

Your plan or account may not include it, or the list is old. Refresh the model list and choose another model. Your draft is kept.

## The agent does not ask before running commands

The chat is in **Full access**, which is the default. Change it with the shield in the message field, and for new chats in **Settings → Providers**. See [Approvals](/docs/guides/chat/approvals/).

## A subagent seems stuck

After five minutes without activity its row says so. Open it to see the last step. It may be waiting for your permission. If not, stop it and tell the agent what happened.

## The usage meter shows a warning

Open the usage menu to read the answer of the CLI. For Claude, the meter works only after you enable usage tracking.
