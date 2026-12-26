---
title: "GitHub and GitLab"
description: "Find a review, comment on a change and follow its pipeline or checks."
---

## Connect

Open the page of your [space](/docs/guides/workspaces/organize/#spaces) in **Settings → Spaces** and choose **Connect** beside GitLab or GitHub. Pick an account from another space, a sign-in from `gh` or `glab`, or a new token. For GitLab, use a token with `read_api` to browse. Comments, approvals and pipeline actions need `api` and the corresponding project permissions.

For a self-managed GitLab server, enter its HTTPS address when adding the token. If you use `glab`, sign in to that host and set `GITLAB_HOST` in the environment that starts Soviff.

The queue shows reviews for the projects of the space. In the repository list choose **All repositories** to search the whole account, including repositories with no local checkout. To work with a second GitLab server or account, create another space.

## Find a merge request

Open **GitLab** in the sidebar. Switch between a list and a split view. Select **Review requested**, **Assigned to me**, **Created by me** or **All roles**, then choose the request state.

Search titles and descriptions, or enter an IID such as `!42` when searching project repositories. Click the search field to add a filter: author, assignee, reviewer, label, milestone, source or target branch, or draft status. Choose a value from the list, or type it and press Enter. Several labels can be combined. Pipeline status and open threads filter the loaded page. Click a filter to change it, or press Backspace to remove the last one. The bookmark button saves a named search locally for the chosen account, space and repository scope.

Suggestions include people, labels, milestones and branches from the projects of the space. If a list cannot be loaded, enter the exact name.

Choosing a person clears the default **Assigned to me** restriction. You can still combine an explicitly selected queue with a different role, such as **Review requested** and another author.

**New MR** opens a workspace picker. Check the source and target branches, edit the description, then choose **Push & Create MR** to publish.

## Review a change

![Merge request overview with an open thread, approvals and pipeline status](../../../../../assets/screenshots/gitlab-review.png)

Click the merge request number to open it in GitLab. Soviff can display uploaded images up to 10 MiB in descriptions and comments. Click an image to open it full size. Choose **Retry attachment** if it fails to load.

In **Overview**, filter the activity or move between unresolved threads with the arrows. Reply, resolve or reopen a thread, or add a new comment. **Preview** renders your Markdown. Use **Start a thread** for a discussion that can be resolved.

A suggested change shows the old and new code. **Apply** commits it to the source branch.

Click a file name in a thread to open the branch changes in its local workspace. Diffs live there, in the **Git** panel beside the chat.

If GitLab allows you to approve, review the commit shown in the confirmation. You can revoke your approval. Projects that require another sign-in may ask you to finish in GitLab.

### Edit labels

Select **Edit** beside **Labels** or click a label in **Overview**. Search project and group labels and check the ones you want. Choose **Save labels** to apply your additions and removals. **Clear selection** removes all labels you had selected once you save. **Cancel** discards your changes.

Editing requires permission to update the merge request. The picker offers existing labels. Create new labels in GitLab.

### Open the code

**Open workspace** shows the local changes against the target branch. When there are no branch changes, Soviff opens changes in the working copy or the Git graph. Existing chats stay in their tabs.

- **Start workspace** opens the worktree form for this repository and source branch. Check the revision and the destination folder. Soviff preserves an existing local branch and its commits. If the revision needs to be fetched from the configured origin, use **Fetch and create**. Fork requests use a separate local branch such as `mr/42`.
- **Add project** lets you open a local checkout or clone the merge request repository. Soviff checks its origin before creating a worktree.
- **Chat** prepares a draft for an agent. The workspace form starts with **No agent**. Choose an agent explicitly to start one while creating the worktree.

## Check pipelines

![Pipeline stages and a failed job with the test output](../../../../../assets/screenshots/gitlab-pipeline.png)

Select a CI icon in the list or open **Pipelines** inside the request. Pick a run and a job to see its log. **Jobs** includes earlier attempts. Soviff shows the last 256 KiB of a large log. Use the job link to see the rest in GitLab.

- **Retry** retries the failed or canceled jobs in the selected pipeline.
- **Run pipeline** creates a new merge request pipeline. The project must support merge request pipelines. Start new pipelines for fork requests in GitLab.

Check the project, request, branch and revision before confirming. If GitLab takes time to update, wait for the new pipeline number to appear in the history before trying again.

## Use a chat beside the review

Choose **Chat** on the request, **Ask agent** on a discussion or **Analyze with agent** on a job. Select a local workspace, check its branch and review the material. Remove any sensitive log lines before sending. You can start a new draft or add to an existing one.

**Open beside** keeps the review visible in the main window. Open the same chat in its workspace to edit files or run commands. Hiding the chat keeps the session available.

## GitHub

**GitHub** has the same queue, filters, split view and review page for pull requests. A few things follow GitHub:

- **Checks** lists the GitHub Actions runs of the pull request branch, with jobs and logs. **Retry** runs the failed or canceled jobs again. Checks from other services are under **Other checks** and open in the browser. Start new runs in GitHub.
- You cannot approve your own pull request. Revoking an approval dismisses your review and needs write access to the repository.
- Plain comments have no replies. Reply in a thread instead.

A token needs access to pull requests, issues, Actions and commit statuses.

## Issues

Switch to **Issues** at the top of the GitLab or GitHub page. Open an issue to read its comments and prepare a workspace.

## Events

While Soviff runs, it checks connected services every two minutes. New comments, mentions, review requests, assignments, failed checks and merges appear in **Activity inbox**. Comments on one review are grouped. Click an event to open the review.

To stop events, turn off **Show events in Activity inbox** on the page of the space. GitHub events need a classic token with the `notifications` scope or a sign-in from `gh`.
