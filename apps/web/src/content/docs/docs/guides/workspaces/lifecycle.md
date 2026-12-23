---
title: "Sleep, archive and clean up"
description: "Free memory and disk space without losing branches or uncommitted work."
---

| Action | Folder | Branch | Chats |
| --- | --- | --- | --- |
| **Sleep** | Kept | Kept | Kept. **Wake** brings them back with your draft |
| **Archive** | Removed after the archive script | Kept | Kept. You can restore the workspace |
| **Delete** | Removed | Kept if it has unmerged commits | Kept unless you choose otherwise |
| **Hide from Soviff** | Kept | Kept | Kept. Only the entry disappears |

Before it deletes anything, Soviff lists uncommitted changes, local files, unpushed commits and submodules. Force deletion is a separate choice.

## Clean up many at once

**Settings → Workspaces → Clean up workspaces…** groups worktrees by what would be lost and can measure their size.

![Workspace settings with automatic and manual cleanup](../../../../../assets/screenshots/settings-workspaces.png)

## Automatic cleanup

**Automatically delete merged workspaces** checks once a day and removes a workspace only if its pull request is merged, it has no local changes and it has been idle for the set number of days, 30 by default. It is off until you turn it on. Use **Preview cleanup** to see what it would remove.
