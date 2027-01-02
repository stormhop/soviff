# Changelog

## [Unreleased]

### Added

- Adjust the interface font size in Settings → Appearance and the message and input font size in Settings → Chat. Both start one pixel smaller.
- Graphite is a new dark theme for the app, code editor and terminal.
- Jump directly to a space with Control+1–9 on macOS or Alt+1–9 on Windows and Linux.

### Changed

- Soviff is now Tovvu. Install this beta separately. Tovvu starts with its own local profile, so reconnect your projects and accounts and pair your phone again. Your Soviff data stays in place.
- The CLI is now `tovvu`. Rename `soviff.yaml` to `tovvu.yaml` in projects that use setup scripts or shared directories.

- The sidebars and status bar now share a single background. The workspace sits on a rounded sheet that narrows when you open the right sidebar. Chats opened beside Jira, GitLab or GitHub get their own sheet.
- Each split pane has its own rounded sheet. Drag the gap between panes to resize them. Back and Forward now sit next to the tabs.
- Tasks, projects and chats share one scrolling sidebar. Expand tasks or chats with More and return to the short list with Show less. The current item stays visible.
- The dock at the bottom of the sidebar shows the inbox, connected services and settings. Unread counts are shown for each service, and the inbox opens as a full page.
- The message box groups queued messages, plans and requests with the current draft and has a thinner focus ring. History separates open and closed chats.
- The space menu shows activity or connected services next to each space, with a check mark for the current space.
- Jira board columns have rounded backgrounds that extend to the bottom of the board, including empty columns.
- Updated the app icon on macOS, Windows and phones, along with the ibex in the sidebar and menu bar. Claude Code, Codex and Antigravity have new icons throughout the app.

### Fixed

- The Jira logo stays blue in every theme. Improved contrast for links, status labels, search hints, switches and keyboard focus across all 12 themes.
- Opening a chat no longer shows a Git error for an unrelated project whose folder was removed.

## [0.1.6] - 2027-01-01

### Added

- Soviff Remote can show all projects, tasks, active agents and chats without a project in one phone session. Switch between repositories in a task and search across chats.
- Pair a phone once. It stays connected until you revoke it or do not use it for 30 days, and finds the computer again after a restart or a new tunnel address without another QR code.
- Install Soviff on the phone as an app. It opens from the Home Screen, scans the pairing code itself and updates automatically. The icon fills its tile and the interface reaches the bottom edge of the screen without a blur over the header.
- The installed phone app can notify you when an agent asks for permission, has a question, finishes or fails. Notifications go from your computer straight to Apple, Google or Mozilla, are encrypted for the phone and contain no chat titles, code or commands. Nothing is sent for muted chats, chats you have already seen on the computer or while the app is open on the phone.
- The phone app shows your chats right away from an encrypted local copy and connects to the computer in the background.
- Attach up to six photos or files to a message from the phone, 3 MiB in total. Photos are scaled down and lose their location data before they are sent.
- Dictate messages on the phone in Russian, English or Ukrainian. Speech is recognized on the phone after a one-time 36 MB download.
- Remote encrypts browser requests and streams at the application layer. The phone client is served separately from the tunnel, so the tunnel provider cannot replace its code.
- Remote access starts with Soviff while it is on and recovers from tunnel failures by itself.
- Share a single terminal or explicitly grant access to all current and future workspace terminals in app mode. Input requires a separate grant. Reconnecting resumes output without resending commands.
- Manage several chats, attach a file and view project tasks from GitHub, GitLab and Jira. Mobile access remains opt-in.
- Grant access to files, editing and Git separately when pairing a phone. Review staged and unstaged diffs, share a line comment with an agent, edit text, stage or unstage a file, commit and push the current branch.
- Pairing offers three access levels: view only, work with agents and full access. Individual grants can still be customized.
- On the phone, pick the model, reasoning effort and approval mode, and start a chat with its first message in one step. Messages are sent without an extra confirmation, and permission requests can be answered from the Now screen. The chat shows commands, edited files and errors.
- From a phone, create chats, send messages, queue follow-ups, steer supported agents, stop a running task and allow or deny an individual request. If the connection drops, the browser checks the result before you continue.
- Paired browsers can subscribe to chat text and status through the experimental Remote API. The stream resumes after a dropped connection and refreshes the chat when event history is unavailable.
- The mobile reader shows recent chats and agent status by workspace. Follow live replies, read earlier messages and expand tool output without leaving the browser.
- Settings → Remote access can start a temporary Cloudflare tunnel. The connector, about 10 MB, is downloaded on the first start and verified with the Soviff update key, so cloudflared no longer has to be installed. Startup no longer stalls when a VPN leaves the configured DNS server unreachable, and failed attempts are retried. Pair a browser by QR code, choose a single project or the entire app and revoke devices or stop sharing. Access starts in read-only mode. This experimental feature is off by default.

### Changed

- The PR, MR and Issues switch in GitHub and GitLab has icons.
- First-run setup keeps its steps and buttons in the center of a large window.
- Settings are easier to find. Updates have their own section with the version, update mode and What's new, and a dot marks it when a new version is available. Open files in moved to Editor, Skip Codex reset confirmation moved to the Codex accounts, and Workspaces is now called Worktrees.

### Fixed

- Counts next to Tasks, Projects and Chats in the sidebar line up with their labels.
- What's new opens with its text instead of an empty window that filled in a moment later.
- Settings open faster the first time. They load in the background after startup, and drawing them blocks the window less.

## [0.1.5] - 2026-12-31

### Added

- Tasks bring several repositories together. Describe the work on the home screen or start from a Jira issue, choose the repositories, and Soviff creates a worktree with the same branch in each one. The agent of the shared chat works in all of them and shows the changes by repository, and undo restores every repository at once. Each repository keeps its own chats, files, Git and terminal. Chats in projects and without a project work as before.
- Choose the branch each repository of a task starts from. Soviff updates the branch lists from the server, shows where a branch is missing, and starts from its latest commit. Set the base and the new branch once for all repositories or change them in the row of one. Your choice is remembered for each repository, and a base such as `18.0.x/release` with the key EFA-123 suggests `18.0.x/EFA-123`.
- Chat status looks the same everywhere: an orange question mark when an agent needs you, a red dot for a new failure, a yellow spinner for work in progress and a green dot for a new answer. A failure you have already read no longer lights its project, and chats of a task no longer light the project of the repository.
- The sidebar has three lists, Tasks, Projects and Chats, and shows one at a time in full height. Each space remembers its list, and opening a task, project or chat switches to the right one. A line above the lists appears when an agent waits for you. Each task shows whether it waits for you, is in progress, has work that is not pushed, or is pushed.
- Commit and push all repositories of a task from its overview with one message. If one push fails, the others still go through and you can retry the rest. Finish the task is always available there, also for a task that was cancelled.
- A repository of a task opens with a new chat instead of an empty page. When several agents are available, New chat on an empty page names the agent it uses.
- Create a task without a message: enter a branch or a name, and Soviff prepares the worktrees. The agent starts when you write to it.
- Repositories that are not in Soviff yet can join a task from the same form: pick a folder next to your projects, find a repository in GitLab or GitHub, or paste a link to clone it.
- Open in main folder shows the latest commit of a worktree in the main folder of the project, so you can run it in your usual setup, and one button returns the previous branch. Soviff refuses to switch while the main folder has uncommitted changes.
- When you delete a worktree from the right sidebar, choose what happens to its branch: keep it, open it in the main folder together with its chats, or delete it.
- Changes in GitLab merge requests and GitHub pull requests show every file in one scrollable view, with a file tree on the left. Discussions and new comments sit under their line of code, the changed part of a line is highlighted, and files can be viewed side by side or collapsed. Unresolved threads have their own list and a button that jumps to the next one.
- Merge requests and pull requests have one compact header that stays in place on every tab. It shows the status, title, number and Chat, and the other actions are in a menu. In pull requests, checks, approvals and merging come before the description and comments, and checks that passed are hidden until you ask for them. In merge requests the pipeline, approvals and merge state are separate cards. Send a failed check or pipeline to an agent, jump to the first unresolved thread, and reply from a field right under the discussion. Empty sections no longer take space in the side column.
- GitLab and GitHub lists fit more on the screen: one toolbar, two-line rows with status, checks, threads and people on the right, and no table header. An open review takes the whole height of the section.
- Jira board cards show only the title, type, key, assignee, high priority and agent state. Labels, versions, epics and days in the current status are in the issue panel, where empty fields are folded. The Jira list uses single-line rows, and row actions appear on hover.
- New issues in GitHub and GitLab start from the templates of the repository: Markdown templates, GitHub issue forms with required fields, contact links and private vulnerability reports. Choose assignees, labels and a milestone from lists and write with the comment editor. Every template keeps its own draft, also when the service refuses the issue.
- New merge requests and pull requests have a full form. Search for the source and target branch, on this computer or on the server, and see the commits and the number of changed files before you create anything. The title and the template are filled in, and assignees, reviewers, labels and a milestone are chosen from lists. An open request for the same branches is shown right away.
- Click a commit in a review to see its changes. Commits are grouped by day with the author and check status.
- The log of a running GitLab job updates every three seconds and is marked Live. A button refreshes the pipeline, its jobs and the log. GitHub publishes the log when the job finishes, and there runs, jobs and logs load when you open Checks or refresh. The Auto-refresh switch checks them every 15 seconds, which uses your GitHub API limit, so it is off by default.
- Discussions in GitLab merge requests look like they do in GitLab. A resolved thread keeps its full first comment and shows who resolved it and when. Replies are folded under it with the last author and time. Each comment shows the role of its author and has its own reactions and a menu with the link and Ask agent.
- Merge after in a merge request, Jira work entries and Jira date fields use a calendar that follows the theme and works from the keyboard.
- Voice input recognizes Russian, English and Ukrainian speech on your computer, offline and without a download. Text appears as you speak and audio is never sent anywhere. Press Command+E to start, or hold it to talk. Choose the language and microphone and add your own terms in Settings → Chat. It replaces system dictation.
- The Jira list shows subtasks under their parent issue. Expand an issue to see all of its subtasks, including those assigned to other people.
- Interactive charts and diagrams that Codex creates appear in the chat instead of a technical marker. They run in an isolated frame without access to Soviff or your files.
- First-run setup has a step for MCP servers. Bring them over from the agents and editors you already use, one by one or all at once.

### Changed

- The repository picker in GitHub and GitLab has search and the icons of your projects. The Jira pickers look the same: the board offers boards, the list offers projects, and each remembers its own choice.
- The first screen of the Jira board has search and a compact list. It appears only until you choose a board.
- Resolved conversations in GitHub pull requests name the person who resolved them, and comments show whether the author owns the repository or contributes to it.
- The project list in a new Jira issue contains only projects where you may create issues. Search still finds the others and marks them.
- Links and titles change color on hover instead of being underlined.
- The account button is gone from the headers of Jira, GitLab and GitHub. The account of a space is in its settings, which can also open the service in a browser.
- A narrow Jira list, such as beside an open issue, shows one line per issue with the type, key, title, high priority and assignee. Sorting moved to a button beside the filters.
- Edit merge request uses the same fields, spacing and comment editor as the rest of the app, and errors stay visible above the buttons.

### Fixed

- Scrolling over a suggested change, a code block or pipeline stages moves the page.
- The handle that resizes a description is in the corner of the whole editor.
- Creating a Jira issue explains why issue types did not load, for example when you may not create issues in the project, and offers Retry beside the field. Soviff remembers the project of your last issue, loads every page of required fields and works with Jira Server before 8.4.
- Jira errors show the message from Jira. When GitHub or GitLab refuses a request, the reason is shown too.
- Long Jira issue titles wrap inside chat attachments. The issue key and status stay separate in narrow panes.
- Add to chat puts selected text in the draft of the chat it came from, even with multiple tabs or split panes.
- The macOS 26 Dock icon uses the full yellow background without an extra gray frame.
- Connect works for Jira, GitLab and GitHub during first-run setup and in the separate tasks window.
- Copy beside a Codex or Claude Code update, on ports, in the Jira list and on file paths uses the system clipboard in the desktop app.

## [0.1.4] - 2026-12-30

### Added

- Resolve text conflicts in a file diff. Choose the current change, the incoming change or both for each block, edit the result and mark the file as resolved.
- Save commit templates for a space and use them in all of its projects. `{{branch-tail}}` inserts the part of the branch name after the last slash, and saving a message such as `feat: [APP-123] Title` turns it into a reusable format.
- Import named Ghostty themes for the active terminal color mode, with an option to include font and cursor settings.
- Start a chat without adding a project. Search the same chat history in every space and continue a conversation in a project by copying its messages and selected files.
- Review GitHub pull requests in Conversation, Commits, Checks and Files changed. Follow CodeRabbit findings to the code, comment on a line, request changes, approve workflows from forks and merge the reviewed revision.
- Edit GitLab merge requests, switch between draft and ready, comment on individual lines and confirm a merge when GitLab allows it.
- Double-click a Jira description in the issue preview or full page to edit and preview it in place.
- Receive desktop notifications for new Jira, GitLab and GitHub events. Open an event over your current chat without changing spaces.
- See a blue dot on the Soviff icon in the menu bar while the inbox has unread events. It disappears once everything is read.
- When you remove a project with unsaved files, Soviff lists them and lets you save them, discard them or cancel.
- After a partly completed move of a Jira work entry, Finish the move removes the old entry without logging the time again.

### Changed

- Inbox and Settings share a compact row at the bottom of the sidebar. The same blue and amber badges as in the inbox tabs show unread events and chats waiting for your input.
- GitHub and GitLab issues open as a page from the issue list, the inbox, search and pull requests. Back returns to the previous place, and the list keeps its search, filters and position.
- See reactions on issues and their comments, and add or remove your own.
- Filter the inbox by any combination of agents, Jira, GitLab and GitHub with one button for each source.
- Every inbox event has the same two lines: the title and time, then what happened and where. Reading an event no longer changes its height. Hover over a row for the full title, space and author.
- Browse 20 events at a time in the sidebar or expand the inbox to see related activity alongside the list. New arrivals stay behind a button while you read.
- GitLab and GitHub use English in every app language. Issues and reviews share search, filters, loading feedback and one refresh control.
- Select a commit title to inspect its message, author, revision and parents. Use Chat on an issue or review to prepare a draft.
- Choose an agent from the plus button beside Without a project. Use the arrow beside an agent to select a model, effort and speed before opening the chat.
- Text fields follow the current theme. Sidebar entries and settings sections have space between their selection highlights.
- Every theme has its own full set of status colors. Added and removed lines, passed checks, warnings and inbox badges are easier to tell from regular text, most noticeably green in Flexoki Paper. File diffs use the same green and red as the rest of the app.
- Jira board cards put the summary first. The full issue keeps discussion beside collapsible fields, people and time tracking.
- Stats & Usage puts the estimated cost and each agent's share next to a daily chart, adds a 24-hour view and switches between cost and tokens. One table breaks usage down by model, project, chat or day.

### Fixed

- Switching from Jira, GitLab or GitHub to a space where that service is off or not connected opens the home of the space instead of an empty page.
- Hovered rows and thin dividers on cards are visible in Dark, Catppuccin Mocha, Nord, Tokyo Night and One Dark.
- Files added on both sides of a merge open in an editable diff without an index error.
- Terminal tabs accept input while the shell starts and send it as soon as the session connects.
- Clicking the three dots again to close a project group's menu no longer leaves a focus outline around the group name.
- The suggested next message stays in the message field after you reopen a chat or reload the window.
- Lists no longer jump past their first or last row when you scroll with a trackpad on macOS.
- File diffs scroll more smoothly on macOS, and opening Settings no longer slows scrolling until the next restart.
- Scrollbars look the same everywhere: one thin bar without a track in lists, dialogs, text fields and the terminal. The file editor and file diffs have a wide bar that is easier to grab.
- Usage costs include current GPT-6.3, Gemini 4 and Claude models, Codex Fast mode and requests with a long context. Prices also apply to past chats, and Soviff looks up a public price list once a day when it meets a model it does not know.
- Usage includes Codex subagents under the model they ran on, for past chats as well.
- Usage days follow your time zone.
- Chat actions appear in place of the timestamp when you hover over a chat without a project. Closing the chat returns to Home and keeps your draft.
- Jira keeps your selection and scroll position when you format a description or switch back from a preview. The review links and external link share the same alignment.
- Clicking a review comment leaves the text free of focus borders. Keyboard navigation still shows the focused discussion.
- Nested CodeRabbit findings stay collapsed until opened. Severity labels follow the current theme and workflow approvals have their own row above the check controls.
- Large diffs keep syntax highlighting while scrolling through supported files, without flashing plain text between sections.
- A diff block that covers several files hides the file headers after the first file.
- Reviews with many discussions refresh in the background with shorter pauses.
- The list of chats without a project stays where you scrolled it when another chat updates.
- The inbox shows agents by name.
- GitLab merge requests can show a Jira profile photo when GitLab hides the image and the Jira login includes a domain.
- The space switcher keeps the icon and name together at the left edge and highlights on hover and while open. The inbox counter stays yellow on hover, and the scrollbar keeps its size as you read.
- Delete no longer removes a workspace with uncommitted changes when Always force delete is on. The setting only preselects Force delete, and the choice in the dialog is final.
- The deletion preview has to be reviewed again when the content or staging of a changed file is different, not only the list of files.
- Automatic cleanup keeps workspaces with messages in the queue, and editing the queue counts as activity.
- Removing a project stops the workspaces that are still being created for it.
- The editor notices a file replaced by another program even when its modification time stays the same. Autosave no longer recreates a deleted file.
- Undo after Discard no longer overwrites a newer file that Git ignores. Undo keeps files added with `git add -N` as they were.
- A queued message sent with Steer reaches the agent once. While it is being sent, it cannot be edited or removed. If the agent does not confirm it, the message stays in the queue with an explanation.
- Two quick changes in the settings of a space are both saved, including changes made in another window.
- A terminal closed before it finished opening no longer keeps running without a tab. Text typed before the shell connects is no longer cut off after 256 keystrokes.
- Closing several terminals closes every tab whose process ended and names the ones that could not be closed.
- The inbox reads every page of new Jira, GitLab and GitHub events and ignores late replies from an account that is no longer connected.
- A late reply from the previous GitHub or GitLab account no longer links an old review to a workspace.
- An issue opens with the data of its own space when two spaces have the same repository and issue number.
- Moving a project or changing an account of a space is saved together with clearing old reviews, so an error leaves nothing half done.
- Moving a project group into a new space can be finished after an error.
- Disconnecting an account can be repeated if the keychain was unavailable.
- The inbox keeps its position in the macOS app while older events load.
- Stopping a worker no longer leaves it marked as running when it stops at the last moment.
- Errors in GitHub and GitLab issues are in English like the rest of the page.
- On Windows, agents stop with Soviff even if the app closes unexpectedly while an agent is starting.

## [0.1.3] - 2026-12-28

### Added

- Every space has its own Jira, GitLab and GitHub accounts, so work, clients and personal projects can use different servers. The space is at the top of the sidebar, and everything below it belongs to that space. An account can be shared by several spaces without entering the token again.
- A page for each space in Settings with its connections, projects, agent, permissions and notifications. Soviff points out a project whose repository is on a server the space does not use, and shows which accounts change before you move a project.
- GitHub pull requests have the same screen as GitLab merge requests: a queue with filters and saved searches, a split view, approvals, labels, threads, and GitHub Actions runs with job logs and retry.
- Open Jira, GitLab and GitHub from the sidebar and work in a chat beside an issue or review. Each space remembers its open chat.
- Filter GitLab merge requests and GitHub pull requests right in the search field. Pick an author, assignee, reviewer, label, milestone or branch from a list, combine several filters and save the search. Reply in threads and approve a revision. Run or retry a pipeline, inspect job logs and add the relevant output to a chat draft.
- Suggested changes in GitLab comments show the old and new code, and can be applied from Soviff.
- Click an image in a merge request, issue or comment to open it full size, zoom in and move between images.
- Drag a whole project group to another place, or drag a project or group onto another space.
- Edit Jira fields from the board preview, inspect attached images and find merge requests by issue key.
- Add or remove project and group labels from a GitLab merge request. Open the branch changes in an existing workspace or create a linked worktree at the merge request revision.
- Turn Jira, GitLab or GitHub off in a space that does not need it, from its page in Settings or the service's menu in the sidebar. The account is kept, so you can turn it on again without a token.
- Give Codex, Claude or Antigravity a goal with `/goal`. The agent keeps working until the goal is met. The goal, its state, time and tokens are shown above the message field, where you can pause, resume, edit or clear it.
- New chat commands: `/diff`, `/usage`, `/copy` and `/rename`.
- Settings → MCP servers finds the servers already set up in Codex, Claude Code, Antigravity, Gemini CLI, Cursor, Windsurf, Claude Desktop, VS Code and your projects. Add one and it works in every agent. Soviff checks the connection and lists the server's tools. Remote HTTP and SSE servers can be added too.
- A GitLab merge request shows reactions and who left them, the latest pipeline with its stages and artifacts, and why it cannot be merged. The side panel has assignees, reviewers, linked issues, time tracking and participants, and marks people who cannot merge. You can react and change assignees and reviewers.
- Activity inbox shows new comments, mentions, review requests, assignments, failed checks, merges and Jira status changes from the services of your spaces. Filter events by source, or turn them off for a service in a space.
- See what agents do in every space without switching. Spaces where an agent works, needs you, failed or has a new result appear beside the current one at the top of the sidebar. Point at a space to see its chats and open one. Spaces that do not fit are behind +N, and a hidden sidebar shows a dot when an agent needs you.
- 24 more icons and 5 more colors for spaces. Two spaces cannot have the same icon in the same color, and a new space gets a free combination.

### Changed

- Settings → Integrations is replaced by the pages of spaces. On the first start, each account is turned on only in the spaces that have its repositories or Jira issues. You can change this on the page of a space. Projects without a space go to a new one, and you can sort them right away.
- The All projects view is gone. Search and Activity inbox still cover every space and show which one a result belongs to.
- Permission for agents to change Jira, GitLab and GitHub is set for each space.
- Sidebar menus no longer repeat each other. New groups are in the + menu, new spaces are in the space switcher, and lines show which projects belong to a group.
- A new failure shows ahead of running chats on projects and Jira cards. After you read the failed chat, running work shows first again.
- Assignees, reviewers, labels and participants of a merge request line up in two columns when the panel is narrow. Fields without a value are hidden there.
- My work in Jira gives the whole width to the week. Issues are picked in the Log time window, so the separate issue list is gone.

### Fixed

- The log of a session from another app shows formatted replies with tables and code, without internal Codex markup.
- Chats open from History right away. Before, every click waited until Git had checked all your projects.
- Projects in a group no longer show through the project name that stays at the top of the sidebar while you scroll.
- Drop-down lists scroll with the wheel and a scrollbar, and no longer move by themselves when the pointer rests near an edge.
- The week in My work no longer has a needless horizontal scrollbar, and the Log time button fits on weekends.
- Issues found by search in the Log time window show their type, like recent ones.
- Text no longer jumps up and down in every chat while you drag the divider of a split or the edge of a sidebar.
- Long merge request queues open much faster when a space has many repositories. Pages are now sorted across all of them, and the previous list stays visible while the next one loads.
- Photos of GitLab users load when the server keeps them in separate storage. If GitLab shows them only after a browser sign-in, Soviff uses the photo from Jira Server.
- Comments from review bots no longer show hidden markers and raw Markdown, and keep their titles.
- `soviff jira` uses the Jira account of the space the chat belongs to. It always used the active account before.
- A rejected token is shown where it matters, with a button to update it. Other accounts and spaces keep working.
- Jira now handles fields that only allow adding or removing values and loads protected issue images with the selected account.
- The GitLab workspace action opens the code for the merge request. If the repository is missing, Soviff offers to add it.
- GitLab keeps the filters and columns in place while results load. Reviews show participant photos and uploaded images, and job logs keep their scroll position when you switch tabs.
- Tab accepts the suggested next message after you click the answer or the chat's tab, instead of moving to another control.
- A new agent rule applies to every agent and project you chose. After Always allow in a chat, it could silently cover only that chat's agent.
- Removing an MCP server or one of its environment variables really removes it. The variables could stay, or move to the next server in the list.
- Always allow is kept when you edit agent rules in Settings right after it.
- File search looks in hidden folders such as `.github`, skips files it cannot read instead of failing, and understands `\d` in regular expressions without ripgrep.
- Files and folders can be renamed when only the letter case changes on macOS.
- Duplicating a folder copies its symbolic links, and a failed copy leaves nothing behind.
- Chat search shows the text around the match for words with capital letters in Russian and other languages.
- Removing the open project keeps you in the same space instead of opening a project from another one.
- Opening a diff no longer stalls the window when several long chats are open.
- Menus in the sidebar and in chats open faster, and switching spaces is smoother.
- Scrolling up in a chat with long agent turns no longer jumps or fills the screen with “Loading message…”.
- The window prepares its memory when you return to it after a break, so the first click is less likely to freeze when the Mac is low on memory.
- A team review no longer stops when files in the workspace change while it runs. The reviewer checks the new version in the same chat. Committing or staging the reviewed files does not restart it.
- A chat asks for attention in the sidebar and tabs when its team waits for your decision, such as requested changes or an interrupted review.
- Antigravity accepts pasted images and shows them above the message field, like other agents. Pasting an image no longer makes the message field jump.
- Files attached to a sent message are shown by name instead of their full path.
- Antigravity knows which GitHub, GitLab and Jira accounts are connected in the space and uses them instead of asking you to sign in to `glab`.
- Links to files in chat are highlighted with the rest of the text, and you can select part of a link without opening it.
- Text typed right after sending a message stays on the first line, and the message field keeps the focus.

## [0.1.2] - 2026-12-25

### Fixed

- Files and diffs scroll smoothly again on macOS. Scrolling could drop to about six frames per second, most of all with several chats open.
- Words, table rows and code that are already on screen no longer flicker while an answer is being written.
- The update notice opens the Updates section with the release notes, not the top of Settings, and no longer covers them.
- Release notes of an available update are shown in your language.
- After an update, Soviff opens your workspace instead of Settings.
- Messages about stopping a process on a port and copying its address follow the interface language.

## [0.1.1] - 2026-12-25

### Added

- Agents can read GitHub and GitLab issues, reviews, diffs and failed job logs with `soviff github` and `soviff gitlab`, using the account connected in Soviff and never seeing the token. Install the skill in Settings → Integrations. Comments, review replies, new issues and new pull or merge requests are off until you allow them.
- The Jira board shows the columns, quick filters and swimlanes of your board, with days in status, epic and version on each card. While you drag a card, each column shows the statuses it can move to. A change can be undone, and a card returns to its place if Jira refuses it.
- Open a Jira issue as a full page with details, description, comments, people, time tracking and dates.
- Start a chat from a Jira issue in the repository you choose, on its current branch. Pick which parts of the issue the agent gets, and send the message or open it as a draft. The chat keeps the issue at the top, where you can change its status and log time.
- My work shows the time you logged in Jira by week. Log time to an issue for a day or a period, edit or delete entries, and add time suggested from your chats.
- Jump to (⌘J) finds agent sessions started outside Soviff, such as in a terminal or in Orca, and opens them as chats.
- After an update, a What's new window lists the main changes. Open it again from the Beta menu in the status bar. Release notes in Settings are formatted.
- Create a project group from the + button above the project list or from the space switcher.

### Changed

- The + button next to a project starts a chat or a terminal in every project. New worktree is the last item of the menu, and the start screen, empty tabs and Jump to no longer suggest one. ⌘N starts a chat, and ⇧⌘N creates a worktree.
- Chat history shows sessions from disk by default, updates while it is open, and can be limited to the current space.
- Choosing a space opens its last workspace, or a new chat in one of its projects. Recent chats and project pickers follow the space.
- Activity inbox keeps the agent icon when you point at an event. Point at the icon itself to select the event.
- Tasks opens next to the sidebar, so your projects and chats stay one click away. Hide the sidebar with ⌘B to give a wide board the whole window.
- Chat history moved from the Agents page to the right panel, next to Files and Git, so the current chat stays in view. It starts with the current project, groups chats by day and opens one with a single click. Open it with ⌘⇧H, from a project's menu, or from Jump to with your search text.
- Skills moved to Settings → Agents. Your own and project skills come first, and built-in and plugin skills are in a collapsed group. Manage skills in the `/` menu opens the section.
- The right panel shows Files, Git or History one at a time, with icons instead of labels.
- The icon strip on the left is gone, which leaves more room for chats and files. Tasks (⇧⌘J) and Activity inbox are rows at the top of the sidebar, and Settings is at the bottom. Activity inbox shows how many chats need you, or how many events are unread, and a second click returns to your projects. Show current session is in the project filter menu.
- Search is a field at the top of the sidebar, above the space switcher. It opens the same Jump to window as before.
- Lists, chats, files, Git, settings and issues show their outline while they load, instead of a spinner or a blank screen.
- Starting a chat from a Jira issue picks the repository from a searchable list and remembers your last choice for the Jira project.
- Issues in the Jira list and on the board start a chat instead of a new workspace.
- The Jira section shows when it is loading. Switching a filter, board, week or site dims the old data and shows a progress line, and a card being saved has its own indicator. Filters on the board wait only for the cards, while column totals and days in status load separately.
- Interface and chat text is 1 px smaller. Code and terminal font sizes stay under your control in Settings.

### Removed

- The Chats panel. Questions and approvals are in Activity inbox, and all sessions are in History.
- The workspace board and its custom statuses. Workspaces keep the four built-in statuses in their menu, details and the Status grouping.

### Fixed

- When an agent switches branches during a turn, the changed files card and its diffs show only the agent's edits on the new branch, not every difference between the two branches.
- A failure in one tab, panel or page no longer replaces the whole window. The rest keeps working, and the failed part has a Retry button.
- An internal error while handling a request no longer closes the app. It is written to the log and shown as a message.
- When a project folder is deleted or moved, its empty workspace offers to locate the folder or remove the project. The Git panel explains a missing folder or repository instead of showing raw Git output.
- Jira explains an unreachable site, a timeout, an expired token and a VPN sign-in page in plain words.
- Creating a chat no longer flashes an empty message field at the bottom of the window.
- Tabs scroll smoothly with a trackpad and no longer jump at the ends of the strip.
- Antigravity sessions from Orca and sessions of additional Codex, Claude and Antigravity accounts appear in Chat history. A session that Antigravity cannot load continues in a new one with its recent messages.
- Shortcuts for Files, Git and History work on the start screen.
- Jump to skips empty chats in the recent list and shows their name in your language.
- Jira cards, issues, comments and assignee lists show profile pictures from Jira.
- The Jira board no longer shows the backlog column that Jira itself keeps off a Kanban board.
- A new Jira comment appears right away even if you close the issue while it is being sent.
- Descriptions and comments from self-hosted Jira show headings, lists, tables and code instead of raw markup.
- Assigning an issue to yourself works on self-hosted Jira.
- Column headings in the Jira list line up with the rows, and errors in the Jira section have a Retry button.
- Self-hosted Jira sites connect and stay available on macOS. A site that failed with "invalid character 'b' after top-level value" works without entering the token again.
- Next message suggestions from Codex and Claude Code appear in the message field as soon as they are ready. Press Tab to accept one.
- The answer field in an agent question grows with your text on macOS versions where it stayed one line high.
- Worker reports, tasks and questions in Teams show formatted Markdown. A long reviewer report scrolls in the issue card instead of being cut to two lines.
- Review task names in Teams follow the interface language, and worker details show the provider name and start with the report.
- Run statistics, worker details, review results and branch changes in Teams have a close button and a single scrollbar that no longer covers text. Run statistics opens at its final size.
- The Git panel uses all available width for the branch name and shows the full name on hover.
- The Teams panel lines up with the message field in a split chat.
- A project no longer keeps its error dot after you have read the failed chat, and a running chat shows ahead of an older failure.
- Resizing a split with several chats open is smooth.
- Switching between recent chats in a workspace is about three times faster on macOS.
- The + button for a comment in a diff stays at one place next to the line, wherever the pointer is in the row, and also works on removed lines in the inline view.
- When an open file is deleted from disk, its tab says so instead of showing a raw error. If the file is still staged, the tab warns that a commit will include it and offers to unstage or restore it. Unsaved changes are kept and can be saved as the file again.
- The commit message field is locked until at least one file is staged and tells you why. Your draft is kept, and the field opens when you amend the last commit.
- Task lists in chat show the checkbox next to its text instead of on a separate line.
- On macOS, lists and chats have a thin scroll bar that no longer widens into a gray track under the pointer. Panel headers no longer leave an empty strip on the right when a mouse is connected.
- Selecting text in a chat on macOS highlights only the text, not the whole width of the block.
- On Windows, sessions and plugin skills are found when the path to their folder contains square brackets.

## [0.1.0] - 2026-12-24

The first public beta of Soviff. Features may change before 1.0.

### Agents and chat

- Codex, Claude Code and Antigravity share one chat, with approvals, plans, agent questions and a message queue. They use the CLI sign-ins you already have, or Soviff installs its own copy.
- Four permission modes, and agent rules that block chosen commands and file changes in every mode.
- Undo turn restores the files a Codex or Claude Code turn changed and returns your message to the message field.
- Rewind a chat, fork an answer into a split pane or hand the work to another agent.
- Subagents and background commands open from the chat with live output and can be stopped.
- Attach files, diffs, images and videos. Add notes to a spot or area of an image or video frame.
- A Skills page to find, edit, create and install skills for all three agents.

### Workspaces

- Each workspace is a checkout or a Git worktree with its own chats, terminals and tabs.
- Setup and archive scripts from `soviff.yaml`, plus sleep, archive, restore and automatic cleanup.
- Merge and finish merges a worktree branch, then offers to archive or delete the workspace.
- Spaces split projects into areas such as work and study, each with its own agent, permissions and accounts.
- Project groups inside a space. Drag projects in and out, rename or ungroup from the menu, and undo.
- A workspace board with status columns.

### Git and reviews

- Edit a diff in place, leave line notes for the agent, and stage files or single hunks.
- Commit, push, pull, fetch and rebase. Discarded changes can be undone.
- Git Graph with filters, checkout, cherry-pick and revert.
- GitHub pull requests and GitLab merge requests with discussions, checks and diffs.
- Jira boards linked to workspaces. Agents can read issues with `soviff jira`.

### Teams

- A coordinator splits a task between agents and collects their reports, with an optional reviewer.
- Workers can share one workspace, edit in separate worktrees or do read-only research in parallel.
- Run statistics show queue time, concurrency and token counts.

### Editor, terminal and app

- Monaco editor with autosave, and views for Markdown, CSV, PDF, Mermaid and images.
- Terminals keep running after you close the window.
- Provider limits with reset times and a forecast in the status bar, and token statistics in Settings.
- Eleven themes, English and Russian interfaces, and rebindable shortcuts.
- Beta in the status bar shows the version and links to the bug form and the releases.
- Diagnostics export removes home folder paths and access tokens.

### Platforms

- macOS 15 or later, on Apple silicon and Intel.
- Windows 11 on x64 and ARM64, as an early preview. The installer is not signed, so SmartScreen warns about it. Testing on real devices is not finished.
