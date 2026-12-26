---
title: "Git and reviews"
description: "Fix rejected pushes, authentication errors and reviews that do not load."
---

## Push or fetch fails with an authentication error

Soviff uses the Git on your computer. Run `git fetch` in a terminal in the same folder. If it fails there too, fix your SSH key or credential helper first. On macOS you can add a key to the keychain, so apps can use it without asking:

```bash
ssh-add --apple-use-keychain ~/.ssh/id_ed25519
```

## Push was rejected

The remote has commits you do not have. Choose **Pull** or **Sync**. Use **Force push with lease** only after a rebase, and only on your own branch.

## Commit fails

Read the hook output in the message. If Git does not know who you are, fill in the form with your name and email.

## The base branch in the comparison is wrong

Click **Compare to** in the Git panel and pick another branch. Soviff remembers it.

## A review or board does not load

The message tells a timeout from missing access. For access problems, check the scopes of your token on the page of the space in **Settings → Spaces** and that the right account is active. If a [space](/docs/guides/workspaces/organize/#spaces) is selected, it may use another account.
