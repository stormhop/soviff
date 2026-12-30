---
title: "GitHub and GitLab"
description: "Find a review, comment on a change and follow its pipeline or checks."
---

GitLab and GitHub controls use English in all app languages. Your project names, descriptions and comments keep their original text.

## Connect

Open the page of your [space](/docs/guides/workspaces/organize/#spaces) in **Settings → Spaces** and choose **Connect** beside GitLab or GitHub. Pick an account from another space, a sign-in from `gh` or `glab`, or a new token. For GitLab, use a token with `read_api` to browse. Comments, approvals and pipeline actions need `api` and the corresponding project permissions.

For a self-managed GitLab server, enter its HTTPS address when adding the token. If you use `glab`, sign in to that host and set `GITLAB_HOST` in the environment that starts Soviff.

The queue shows reviews for the projects of the space. Open the repository list at the top to search for a repository, or choose **All repositories** to search the whole account, including repositories with no local checkout. To work with a second GitLab server or account, create another space.

If GitLab hides a profile photo or provides a default icon, Soviff looks for a photo in Jira Server or Data Center connected to the same space. It checks the exact username first. If that login is missing, Soviff uses a photo only when one active Jira username matches the GitLab login before the `@` sign.

## Find a merge request

Open **GitLab** in the sidebar. Switch between a list and a split view. Select **Review requested**, **Assigned to me**, **Created by me** or **All roles**, then choose the request state.

Search titles and descriptions, or enter an IID such as `!42` when searching project repositories. Click the search field to add a filter: author, assignee, reviewer, label, milestone, source or target branch, or draft status. Choose a value from the list, or type it and press Enter. Several labels can be combined. Pipeline status and open threads filter the loaded page. Click a filter to change it, or press Backspace to remove the last one. The bookmark button saves a named search locally for the chosen account, space and repository scope.

Suggestions include people, labels, milestones and branches from the projects of the space. If a list cannot be loaded, enter the exact name.

Choosing a person clears the default **Assigned to me** restriction. You can still combine an explicitly selected queue with a different role, such as **Review requested** and another author.

**New MR** and **New PR** open a form. Search for the source and target branch, on this computer or on the server. The form shows the commits and the number of changed files, fills in the title and applies the default template. Choose assignees, reviewers, labels and a milestone, then create the request. Soviff pushes a local branch first.

## Review a change

![Merge request overview with an open thread, approvals and pipeline status](../../../../../assets/screenshots/gitlab-review.png)

Click the merge request number to open it in GitLab. Soviff can display uploaded images up to 10 MiB in descriptions and comments. Click an image to open it full size. Choose **Retry attachment** if it fails to load.

In **Overview**, filter the activity or move between unresolved threads with the arrows. Reply, resolve or reopen a thread, react to a comment, or add a new one. A resolved thread shows who resolved it and when, and its replies are folded under the first comment. **Preview** renders your Markdown. Use **Start a thread** for a discussion that can be resolved.

A suggested change shows the old and new code. **Apply** commits it to the source branch.

Choose **Commits** and select a title to see the message and the changes of that commit. The link icon opens it in the browser.

Open **Changes** and hover a line. Click **+** and write your comment, then select **Add comment**. You can switch files without losing the draft. Click a file name in a thread to jump to the line under discussion. The comment icon beside the line takes you back to the thread. If the branch changes while you write, check the new diff before posting.

If GitLab collapses a large file, choose **Load full diff**. Some files exceed the server's own limits. Soviff shows up to 3,000 files per review and loads up to 32 MiB of patches in the initial response.

If GitLab allows you to approve, review the commit shown in the confirmation. You can revoke your approval. Projects that require another sign-in may ask you to finish in GitLab.

When GitLab allows merging, check the method, target branch and commit. The confirmation shows the saved squash and source branch settings. You can change the removal option if the project allows it, and enter custom merge and squash messages. Select **Confirm merge** to proceed. If the revision or settings change, refresh the review and check them again.

### Edit labels

Select **Edit** beside **Labels** or click a label in **Overview**. Search project and group labels and check the ones you want. Choose **Save labels** to apply your additions and removals. **Clear selection** removes all labels you had selected once you save. **Cancel** discards your changes.

Editing requires permission to update the merge request. The picker offers existing labels. Create new labels in GitLab.

### Edit a merge request

Select **Mark as draft** or **Mark as ready** next to **Edit**. Your GitLab account must be able to update the request.

Use **Edit** to change the title, description, target branch, milestone, merge options or discussion restrictions. You can also close or reopen the request here. Scheduled merges use local time. Forks can allow commits from members who can merge into the target branch. Assign people and reviewers from the side panel.

Check the changes and select **Save changes**. If someone has edited the request since you opened the form, reopen it to review the latest version before saving.

## Check pipelines

![Pipeline stages and a failed job with the test output](../../../../../assets/screenshots/gitlab-pipeline.png)

Select a CI icon in the list or open **Pipelines** inside the request. Pick a run and a job to see its log. **Jobs** includes earlier attempts. Soviff shows the last 256 KiB of a large log. Use the job link to see the rest in GitLab. The log of a running GitLab job updates every three seconds. The refresh button reloads the pipeline, its jobs and the log.

- **Retry** retries the failed or canceled jobs in the selected pipeline.
- **Run pipeline** creates a new merge request pipeline. The project must support merge request pipelines. Start new pipelines for fork requests in GitLab.

Check the project, request, branch and revision before confirming. If GitLab takes time to update, wait for the new pipeline number to appear in the history before trying again.

## Use a chat beside the review

Choose **Chat** on the request, **Ask agent** on a discussion (in GitLab it is in the comment menu) or **Analyze with agent** on a job. Select a local workspace, check its branch and review the material. Remove any sensitive log lines before sending. You can start a new draft or add to an existing one.

Choose **Without a project** in the main window to review the material without a local checkout. **Open beside** keeps the review visible in the main window. Open the same chat in its workspace to edit files or run commands. Hiding the chat keeps the session available.

## GitHub

![GitHub pull request with inline code review and file counts](../../../../../assets/screenshots/github-review.png)

Open a pull request from **GitHub**. **Conversation** shows the description, commits, reviews, inline discussions and merge requirements. Use **Load full discussion** on a long review. The page refreshes while you work.

- Expand a CodeRabbit finding and follow its link to the discussion. The **@coderabbitai** menu inserts a command into your comment. Review it before clicking **Comment**.
- In **Files changed**, choose a file and hover a line to add a comment. A discussion icon takes you to the existing thread.
- Use **Approve** or **Request changes** to submit a review. You cannot approve your own pull request. Revoking an approval dismisses your review and needs write access.
- **Checks** shows workflow runs, jobs, steps and logs. **Retry** reruns failed or canceled jobs. The data loads when you open the tab or refresh it, and GitHub publishes the log when the job finishes. Turn on **Auto-refresh** to check every 15 seconds while a workflow is running. Each check counts towards your GitHub API limit, so the switch is off by default. External check links open in the browser.
- If a fork needs permission to run CI, review its changes first. **Approve workflows to run** lists the runs and revision. Select **Approve and run** to allow them.
- **Merge status** takes you to the required checks and available merge methods. Confirm the branch and revision before merging or joining the merge queue.

Your account and token need the corresponding permissions. For [workflow approval](https://docs.github.com/en/rest/actions/workflow-runs#approve-a-workflow-run-for-a-fork-pull-request) a fine-grained token needs write access to Actions. For [merging](https://docs.github.com/en/rest/pulls/pulls#merge-a-pull-request) it needs write access to Contents.

## Issues

Switch to **Issues** at the top of the GitLab or GitHub page. The search, sort and create controls stay in place. Filter by state, author, assignee, label or milestone. Save a search with the bookmark button. Choose the list or split view, then open an issue to read the discussion, comment or prepare a chat draft.

**New issue** starts from the issue templates of the repository, including GitHub forms and contact links. Without templates it opens an empty form. Choose assignees, labels and a milestone from the lists. If the service refuses the issue, your text stays in the form. On GitHub these lists appear only when your account may triage issues in the repository.

## Events

While Soviff runs, it checks connected services every two minutes. New comments, mentions, review requests, assignments, failed checks and merges appear in **Inbox**. Comments on one review are grouped. Click an event or its desktop notification to read it over your current screen.

To stop events, turn off **Show events in Activity inbox** on the page of the space. GitHub events need a classic token with the `notifications` scope or a sign-in from `gh`.
