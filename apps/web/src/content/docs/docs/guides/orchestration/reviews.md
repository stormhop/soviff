---
title: "Require a review"
description: "Have a separate agent check the work before you see it."
---

Turn on **Require review** in the team and choose the reviewer's model. Reviews use the reviewer's quota.

| Review timing | What happens |
| --- | --- |
| **After each task** | Tasks that depend on this one wait until it passes |
| **At the end** | Work goes on, and one reviewer checks the finished feature against your request |

**At the end** is available when the team works in one shared folder. Teams with separate worktrees or read-only research review each task.

## When a review asks for changes

Read the findings and choose **Send back for fixes**. The same worker continues, and its new result needs a new review. A failed or interrupted review never counts as approval.

When everything has passed, the coordinator writes one summary. Select **Review passed** to see the findings, or **Open review** to read the whole conversation.

Reviewers are told not to edit files, but they run in the provider's usual permission mode. For a hard guarantee, use [read-only research](/docs/guides/orchestration/parallel-work/#read-only-research).
