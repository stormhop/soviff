---
title: "The app itself"
description: "Fix notifications, search, the recovery screen and find the logs."
---

## Notifications do not arrive

1. Use **Send test notification** in **Settings → Notifications**.
2. Allow notifications for Soviff in macOS System Settings.
3. Check that the chat is not muted and the current space allows notifications.

While you are in Soviff, notifications are hidden by default. Turn off **Suppress while focused** to see them.

## Soviff shows a recovery screen

Choose **Reload**. If it comes back, choose **Open Home** and then **Report a problem**. Chats and files are not affected.

## Search does not find an old message

Choose **Rebuild search index** in **Settings → Maintenance**.

## Shortcuts do not work in the terminal

Set **Shortcuts in terminal** to **Soviff first**. For the opposite problem, choose **Terminal first**.

## Dictation does not start

Allow microphone access in **Settings → macOS Permissions**. Then check the microphone in **Settings → Chat → Voice input**.

## Where are the logs?

The app log is `~/Library/Application Support/Soviff/logs/soviff.log`. Setup script logs are next to it, in `setup-logs`.
