# Changelog

## [Unreleased]

### Added

- The Skills page lists skills for Codex, Claude Code and Antigravity from your home folder, projects and plugins. Search and filter them, read and edit SKILL.md, create a skill for several agents at once, install skills from a GitHub or GitLab link, or move one to the Trash. Plugin and built-in skills are read-only.
- Spaces split projects into areas such as work and study. The switcher above the sidebar filters projects, chats, activity, the workspace board and GitHub and GitLab tasks, puts matches from the space first in Jump to, returns to the last workspace you used there and shows when another space needs you. Move projects from their menu, by dragging in All projects, or several at once in Manage spaces. Press ⇧⌘S to switch. A space can have its own agent, agent permissions, notifications and GitHub and GitLab accounts for new chats, tasks and pull requests.
- Worktrees created outside Soviff appear as a line under their project. Show and open one, show all of them or keep them hidden. Hidden worktrees can be brought back from the project menu.
- Hide from Soviff in the workspace menu removes a worktree from Soviff and keeps its folder, chats and tabs. Undo it right away or bring it back from the project menu.
- A single Codex subagent can be stopped from its panel or the list above the message field.
- Subagents that have been silent for five minutes show how long there has been no activity.
- Next message suggestions in Settings → Chat turns off prompts suggested by Codex and Claude Code. Sending a message now cancels a Codex suggestion that is still being generated.
- Undo turn on the changed files card restores files, removes the turn from the chat and puts your message back in the message field. It works with Codex and Claude Code and can be turned off in Settings → Chat.
- First-run setup installs Codex, Claude Code or Antigravity with one button and shows the download progress.
- If the interface fails, Soviff shows a recovery screen with Reload, Open Home, Copy error and Report a problem.
- Export diagnostics includes the app version, macOS and agent versions and the latest app log. Home folder paths and access tokens are removed. Report a problem in Settings → Maintenance opens a prefilled GitHub form.
- Agent rules in Settings → Providers block commands and file changes in every access mode, for all projects or one of them.
- Discarding changes in Git shows Undo.
- Merge and finish in the workspace menu merges a worktree branch into another branch, then offers to archive or delete the workspace.
- Agents can list and read Jira issues with `soviff jira`. Comments, status changes and new issues need permission in Settings → Integrations.
- Tasks can open in a separate window.
- Add notes to images and videos in chat. Pin a spot or box an area, and Soviff puts the marked image and numbered notes in your draft. Video notes keep the frame and its time.
- Videos linked by an agent or attached to a message play in the chat viewer, with seeking and playback speed. The viewer can also download a file or open it in the editor.
- Settings → Appearance has eleven themes. Pick one light and one dark theme, and Soviff switches between them with the system or stays in the mode you choose. Editors, diffs, code blocks and terminals follow the theme.
- Each chat gets its own scratch directory (`SOVIFF_CHAT_SCRATCH_DIR`). Soviff passes it to agent CLIs and deletes it with the chat.
- Teams can keep one implementation chat for a shared workspace, run read-only research alongside it and review the integrated result at the end. Per-task reviews remain available. Supported models can use High by default and Max for complex assignments.
- Run statistics show time to first worker, active time, queue time, average and peak concurrency, completed-turn tokens and the shared verification plan.

- Windows 11 preview builds for x64 and ARM64 include the desktop and command-line programs. The Windows build adds WebView2 event delivery, native terminals, provider discovery, local token protection and window controls. Native release validation is pending.

- Teams in Settings → Orchestration lets you save a coordinator, an implementation agent and an optional reviewer. Pick a team in an empty chat or on Home. Existing chats keep their assigned roles when you edit a team.
- The workers panel shows launch details and reports, including the model confirmed by the provider when available. You can stop a team, inspect branch changes, retry a failed attempt or return review findings for a new check.
- Read-only research lets workers and reviewers inspect one folder in parallel while the coordinator keeps its own permissions.

### Changed

- The window header uses one button size and one highlight for active tabs and side panels. Split right and Show status bar are now in the pane menu. The owl and app name are gone from the macOS header, and Windows keeps a small owl on the left.
- Worktrees without open chats stay in the project list as their own row, so a worktree you show or create no longer disappears from the sidebar. A worktree without a branch is labelled as a worktree, and one named like its project also shows the parent folder. Hover over a worktree to see its full path and its branch or commit. Clicking a project without open chats starts the chat in its main folder.
- Text sizes, font weights and corner radii follow one scale on every screen. Secondary text on selected rows, worktree labels and project initials are easier to read in every theme.
- Dialogs share one style for field labels, inputs and the button row. The GitHub and GitLab token dialog now matches the Jira one and has a Cancel button.
- Every Settings section shares one layout: flat rows under a heading, controls of the same height, a dot with a label for status, and icon buttons for edit, copy and delete in lists.
- File diffs and the combined diff share one layout, so changing it in Settings or in either view applies to both.
- Settings → Git no longer has Mark file viewed collapses it, which had no effect. App updates are only in Settings → General.
- All themes are calmer: selected rows and secondary buttons use neutral tones, and accents and status colors are less saturated.
- The sidebar always has an icon strip that opens projects, chats or activity one at a time and stays in place when the sidebar is hidden.
- The Activity page and Agent dashboard are gone. The Chats panel groups chats that need you, failed, are in progress or finished recently. You can answer permission requests and stop a turn there. The full list of sessions stays in Agents.
- The Soviff owl and name sit next to the sidebar button. The owl follows the theme color.
- Workspace tabs and the Files / Git switcher now sit in the window header, which frees a row for content. The project and branch appear there only when the sidebar does not list projects.
- The workspace header no longer has a ••• menu. Its actions stay in the sidebar menus and the New tab menu.
- Settings search finds the provider page by “default model”.
- Home no longer shows a theme button in the window header. Change the theme in Settings or from the command palette.
- Secondary text in the Light theme has more contrast.
- Chats start at the top and, once they fill the screen, stay at the latest answer right above the message field. A short last answer no longer leaves empty space below a long chat.
- Opening a chat or sending its first message puts the cursor in the message field unless you have already moved to another control.
- The Markdown editor has a formatting toolbar with all heading levels. A bar above the selected table adds and removes rows and columns.
- Jump to (⌘J) ranks whole words, prefixes and initials ahead of partial matches.
- Notification sounds are new: Chime, Drop, Hoot, Knock, Pulse and Rise. Choose a sound again if you used one of the old built-in sounds.
- The macOS disk image and the Windows setup window have Soviff artwork. Windows setup shows progress and follows the light or dark theme.
- Soviff is licensed under the Apache License 2.0. The app bundle includes the licenses of its npm packages, Go modules and fonts.
- Updating a copy that runs from a disk image or straight from Downloads explains that Soviff must first be moved to Applications.
- Chats no longer repeat the Split right button. It stays in the tab bar above, and in the pane menu when the pane is narrow.
- On macOS, scrolling and animations follow the display refresh rate, up to 120 Hz on ProMotion screens. Files, diffs and long lists previously stopped at 60 frames per second.
- Branch pickers and the Git Graph branch filter list branches by latest commit, newest first.
- Switching back to a recent workspace reuses its tabs. File and diff editors reuse recently hidden views, check for external edits and skip transferring unchanged contents. Restored diff tabs start loading on hover or keyboard focus.
- Opening a chat at the latest message skips older pages. Long responses render in batches, and inactive chats keep recent messages ahead of older payloads.
- The right sidebar Files / Git bar stretches both tabs evenly across the available width and switches to icons with the change count when narrowed.
- Source Control shows added and deleted line counts (`+N -M`) in compact list mode, tree mode and submodule file rows.
- Whole-file added and deleted diffs no longer display red gutter and header strips, and hovering any diff line shows a floating `+` button with click, Shift+click range and vertical drag selection for review notes.
- Review notes and replies open under the selected lines in file diffs and View All. The field grows as you type. Repositioning a draft or scrolling away from a file keeps its text.
- Unified diffs update the syntax colors of removed lines when highlighting finishes. View All keeps the preview in place while the editor loads, and changing wrapping or whitespace preserves the editor.
- Code and diff editors use TextMate color themes (`dark-plus`, `light-plus` and `catppuccin-mocha`) with lazy background semantic syntax highlighting and bracket pair colorization.
- Files, diffs, and code blocks follow the app's Light, Dark, or Catppuccin Mocha theme. The default typeface is Menlo at 14 px in files and 13.5 px in diffs.
- Terminals set to Match app follow the workspace background, including in light mode. Custom palettes and color overrides still take precedence.
- File comparison tabs show Git status. Line numbers sit on a neutral background, and switching between inline and side-by-side views keeps the editor open.
- Clicking inside editors and diffs places the caret without smooth animation delay, cancels pending auto-reveal on user input, resets editor letter spacing and remeasures fonts after webfonts load.

- Settings opens faster on the first visit. Hovering over or focusing the Settings button prepares the dialog in advance.
- Your first team message appears immediately while Soviff checks providers in parallel. If preparation fails, retry with the same attachments and settings or edit the draft. No empty team chat is created.
- The chat composer shows permissions as an icon. Hover to see the current mode. With a team selected, the team menu shows the assigned models and the full team name, and the standalone model picker is hidden.
- Team coordinators receive the combined results after all required reviews pass. Open the review status to see each verdict and its findings. Workers can submit their reports without asking you to approve a reporting command.
- The sidebar keeps permission requests compact and shows the full details before you decide. Requests already visible above the chat input appear only once.
- Tasks now explains GitHub and GitLab timeouts, connection failures and service outages without showing raw request URLs.
- Tasks, Activity, Agents and both boards use their own toolbar as the window title bar, freeing up space for content.
- File and command suggestions open on the side of the message field with more space and keep the keyboard selection in view.
- Russian quota menus now translate Antigravity model groups and time periods. Opening status bar settings scrolls to the section without highlighting the entire group.
- The sidebar places Search, Tasks and Activity above projects. Agents, the workspace board, the agent dashboard and Settings stay at the bottom while the project list scrolls.
- Open chats are grouped by workspace. Each branch has its own collapsible agent list. The active branch and chat are highlighted separately, with the provider, model and last activity beside each chat.
- Provider limits now appear at the bottom left, with resource controls on the right. The compact view shows one meter per provider. Click the limits to see all providers and open a provider to pin a quota window or check its reset time.
- Home brings together the workspace picker, suggested prompts and recent conversations. New chat tabs show the current project and branch above the message field. Use Home in the window header to switch projects or resume a conversation without closing tabs.
- Chat links to local `.html` and `.htm` files open in the system browser by default. Choose Open in editor to view the source.
- Workspaces reopen from local data while Git refreshes projects in the background. Restoring a window leaves unopened tabs unloaded.
- Long chats load recent messages first. Scrolling and search fetch older messages as needed. Closed chats release history from memory while keeping drafts and saved conversations.
- Large folders open faster, and Source Control counts lines in new files as they come into view. Search stops after reaching the result limit.
- Soviff displays preloaded editors and diffs as soon as the tab opens. Closing all terminal sessions releases their renderers and connections.

- Provider limits keep updating while the window is hidden. Soviff checks overdue limits after waking and retries failed checks separately for each provider.
- Soviff picks up externally imported projects, chats and tabs when the window regains focus and while it stays visible.
- If a project folder goes missing, you can still read chat history. Use Locate folder to reconnect a moved project or put the folder back to resume automatically.
- Activity, the agent dashboard, Agents and the workspace board share one page header, filter tabs with counts and a search field that responds to ⌘F. Empty states look the same everywhere.
- Activity keeps unanswered questions and approvals visible after they are read.
- The workspace board fits its columns to the window until you resize one.
- A question card in the chat now joins the message field without a gap.
- Opening a palette or dialog with a shortcut closes any open menu first.
- Provider rows in Settings hide expired usage windows, matching the status bar.
- Inline diffs show the original line number of removed lines, and the light theme uses a softer overview ruler.
- Integrations, Stats & Usage and Maintenance follow the same settings layout as other sections. Integration status uses a dot and label, and Jira's connect button matches other actions.
- Closing the last tab returns to Home. Reopen Closed Tab restores the tab and its workspace. Star on GitHub appears only before the first project is added.
- Command palette entries show icons that match their action.
- The New workspace dialog labels its source tabs, marks optional fields consistently and shows the destination folder relative to your home folder.
- Russian: worktree keeps its Git name, the waiting status reads the same on every screen, and several missing translations were added.

- Chat now uses tighter spacing between messages, consistent action rows and compact tool details. Long prompts fold by rendered height. Code blocks have a wrap toggle, and a reply preview links back to the original message when available.

- The sidebar menu groups actions by chat, workspace and project. Pinning a workspace moves all its open chats to the top of the project. Open in lists available applications, and Copy distinguishes the folder path, workspace name and branch.
- Git history keeps the filter and graph shortcut visible while commits scroll. The comparison picker lists branches immediately and marks the current base once. Git Graph keeps commit actions in view and preserves your reading position when opening or canceling an action.
- Soviff refreshes GitLab project avatars and GitHub owner avatars at startup. You can refresh the avatar in project settings or switch back to it after choosing a custom icon.
- In the project list, agent status stays to the left of the provider icon and the model appears on the right. Hovering over a chat keeps its icons in place.
- Project names stay at the top as you scroll. Collapsed projects fit on one line with colored initials and any requests for attention.
- Click a project name to hide everything below it. When several chats are open in a workspace, the agent count appears below its branch. Click it to fold just the indented session list. Two folded sessions show one provider icon and +1. Longer lists show two icons and the remaining count.
- The limits panel and pinned status bar use new icons for keeping the computer awake, resources, terminals, ports, updates, usage details and docking.
- Elapsed times longer than a day show days and hours. Activity, the board, the agent dashboard and the sidebar inbox show event times in the same format.
- The agent dashboard shows a labeled Stop button. Activity calls its unread filter New and its failure filter Errors, and questions offer Skip as in the chat. The row checkbox replaces the agent icon instead of overlapping it.
- The workspace board hides default branches without open chats until you turn them on in the filters. Default branch cards show the project name.
- The coordinator chat shows how many workers are running, completed and queued. Tasks waiting for a worker, dependencies or a decision appear in the workers panel. Workers are shown by provider name.
- GitHub and GitLab issue states are translated.
- The app is now called Soviff. Use the `soviff` command, `SOVIFF_` environment variables and `soviff.yaml` for workspace hooks. Existing local data stays in its original location.
- Choosing a project folder in the system dialog opens it immediately. Folders without a Git repository stay ordinary folders. The welcome screen hides the history arrows and status bar until you open a project. Create worktree appears only when a Git project is available.
- GitLab and GitHub use Issues, MR and PR in both languages. Assigned to me is a filter above each Issues list. The sidebar menu opens the activity inbox alongside your work. Activity opens the full page and restores the project list.
- In Workspace details, each session shows its tab status on the agent icon. The indicator stays visible when you hover over a row and updates while other chats are open.
- Project and branch pickers, workspace actions and the right sidebar toggle appear only in the workspace. Provider limits remain available across sections.
- Git Graph keeps dates in view and moves commit details below the list in narrow tabs. The compact action bar provides quick access to the diff, branch creation, checkout, cherry-pick and revert.
- Controls, menus, dialogs, status indicators and theme previews share the workspace palette and type scale.
- Agents shows more sessions at once with a narrower preview. Short session logs fit their contents. Tasks, reviews, activity and boards share the same page layout, and dialogs use smaller headings and spacing.
- Sidebar project rows are shorter. Counts and actions appear on hover and disappear when the pointer leaves. Clicking a project without open chats starts a chat with the default provider. The plus button opens worktree creation for Git projects. Start chats and terminals from the project menu.
- Sidebar project icons stay visible on hover. The compact chat list shows status beside the agent icon and hides timestamps.
- New Terminal Tab is now in the workspace actions menu.
- New chats focus the prompt as soon as it is ready, including in split panes. Opening a pane menu keeps focus there until you close it.
- Chat titles now use the first line of your first message. Existing untitled chats get names once, and automatic titles are enabled for existing profiles. You can turn them off in Settings. Empty chats show New chat.
- The elapsed time now appears beside the current action. Empty replies no longer show a copy button.
- The sidebar toggle now sits next to the window controls. The Peek owl stays in the Dock and menu bar.
- Activity sits above Settings. The Help menu and the separate Reviews and checks page have been removed. Pull requests, merge requests and CI results remain available in Tasks.
- Restarting the app clears dashboard indicators for cancelled requests. Hovering over a chat in the sidebar reveals the close button without covering nearby sessions.
- Git menus use smaller text and icons. The branch picker and commit history adjust to the sidebar width.
- The add-project menu opens to the right of the plus button in Projects. Git section actions stay separate on hover. File comparison tabs show the filename, with the path and comparison source available on hover.
- Sidebar icons stay centered when selected on macOS. Busy sessions use a slower spinner and respect reduced motion.
- Choose up to three providers for the status bar in Appearance or leave selection automatic. Pin a quota window to keep that period visible. The chat input shows context use beside its ring.
- Clicking an empty chat input shows the caret without shifting the placeholder. Permission requests stay in the sidebar for background chats and move into the conversation when visible, including in split panes. The sidebar preserves its reading position as requests change.
- Projects show their open sessions in a compact list. Click the project name to fold it or use + to start a chat on a specific branch. Reopen a closed session from the notification or later from Agents. Project pins, folded sections and the last workspace in each project survive a restart.
- Search projects, branches and open sessions from the sidebar filters. Clearing the search restores the previous scroll position. Switch to Workspace details for grouping, drag and drop, multi-selection and workspace actions.
- Files and Git can share the right sidebar with a resizable divider. Each panel keeps its scroll position as you switch workspaces.
- The chat shows compact tabs, a project and branch switcher, and expandable file changes with syntax highlighting. Switching projects preserves the reading position and expanded steps. Expanding a long list of commands keeps the heading in place.
- Git switches between a flat list and a folder tree with file counts and line changes. With View all open, click a file in the tree to jump to it or double-click to open it separately.
- View all gives the full tab to the code. Nearby changes load as you scroll, the current filename stays visible and unsaved edits survive a trip to the end of the list and back.
- Scrolling over a truncated filename, chat title or task now moves the surrounding list.
- Large task lists, review queues, commit file lists and chat patches render only nearby rows. Copying a patch still includes every line.
- Narrow diff views leave more room for code. Unsaved changes remain visible on selected and pinned tabs.
- Worker chats can stay beside the coordinator after reopening the window. Each worker keeps its own branch and workspace.
- Switching from a PDF to Markdown in WebKit no longer leaves a text selection handler attached to the closed document.
- On macOS, the editor uses the native clipboard for explicit text copies. Clicking elsewhere in the window no longer queues clipboard writes.
- Refresh controls now share one animation, including account checks and integrations. The Antigravity settings page shows the provider heading once.
- Settings now opens over the current workspace and keeps chats and terminals mounted. Jump to the relevant section from chat, terminal or project menus. Switch between app and project settings, search for individual controls, filter modified preferences and reset them one at a time.
- Providers now groups accounts, cached limits and CLI launch options by provider. Appearance, chat, editor and terminal settings include previews. Stats shows totals, daily usage by provider, model and project rankings, and a download button to save the summary as a PNG.
- Settings uses the same text size as the workspace sidebar. Numeric fields support typing, arrow keys and step buttons. The status bar and its preview share quota meters, and the usage menu opens the relevant appearance settings directly.
- Fixed keyboard handling for accounts and shortcut recording, settings search targets, field validation and chart date alignment. Dragging the right sidebar avoids re-rendering its panels on every width change.

- First-run setup now has a five-step sidebar, theme and language choices, and cards for agents, permissions, integrations and project sources.

- Tasks keeps the source switcher and refresh button in place across Jira, GitHub and GitLab. Empty review queues link to your own requests, and searching keeps the selected queue.
- GitHub and GitLab issues open in an expandable view with a section outline, formatted descriptions and comments, and code blocks with syntax highlighting, line wrapping and a copy button.
- Issue filters apply before pagination. Jira search can load more results, and projects with the same ID on different Jira sites stay separate when creating an issue.
- Jira boards and lists show linked workspaces and agent status. Open an issue alongside either view to edit its fields, read comments or continue in its workspace.
- Tasks opens Jira boards with sprint and assignee filters. Drag cards through permitted workflow transitions, reorder ranked boards and search the editable fields of an issue, including custom fields.
- Review queues and headers take less space. Discussions show individual replies and link to the relevant lines in the diff. Scroll code independently, wrap long lines and move between files without losing your place in the conversation.
- Browse GitLab merge requests and GitHub pull requests across repositories by assignment, requested review or authorship. Read discussions, reply, resolve threads, inspect checks and open file diffs alongside the queue.
- Connect GitHub and GitLab with personal tokens in macOS Keychain or keep using the CLI. Switch accounts for each integration in Tasks or Settings. The selection applies to hosted API calls across Soviff and leaves Git transport credentials unchanged.

- Command, jump and file palettes share a compact search layout. The new workspace dialog previews its branch and checkout folder before creation.

- Activity pairs its event feed with question and permission details. The Agent dashboard groups requests, running sessions, errors and recent results across projects. Review commands, answer requests, open child sessions or stop a running turn with confirmation. Hidden sessions can be restored.

- Agents brings open tabs, closed chats and local sessions together. Closed chats show the project, branch and agent. Click Reopen tab or press Enter to return a chat to its original pane and position when available. Search with ⌘F or click a row to preview. The list, preview and log stop at their scroll boundaries without bouncing. Long logs open at the latest message and load earlier pages on scroll. You can delete a chat from Soviff or move its local transcript to Trash separately.

- Files and Git share header and row heights. File search modes share one field, and Source Control actions appear on hover or keyboard focus without moving file paths. Git Graph uses the app palette with branch labels that shrink to fit.

- Detailed mode shows five-hour and weekly quotas together when space allows. Click the limits in the status bar and expand a provider to see all windows, spending pace and estimated time to exhaustion, open its account or apply a saved Codex reset.

- Workspace tabs now use compact pills with pinned, color, unread and preview indicators. The new-tab menu shows labeled commands and shortcuts, and each eligible pane has a split button.

- Workspace details shows the main checkout, folder paths, branch status, inline permissions and wake actions. Git diff counts are hidden from workspace rows and previews.

- Updated the light and dark palettes, bundled IBM Plex Sans and Mono, and refreshed shared controls and dialogs. The warm dark palette is now the default dark theme. Catppuccin Mocha stays available in Appearance. Chat messages use 14 px text.
- Fixed an empty header strip above Activity, Tasks, the dashboard and the workspace board, an empty Agents page when the first workspace was asleep, raw key names in palette shortcuts, absolute temporary paths in diff headers, and pull request states shown as verbs in Russian.

- Simple replies start directly with the answer. Hover over the timestamp to see how long the reply took. Prompts sit on a left rule, tool steps read as a checklist, and file edits show as diff cards with an Open diff link. The question rail on the right edge stays as before: hover a tick to preview a prompt, or a filterable list in long chats. Chat error banners line up with the conversation column. The approval request, queue and composer now stack into one card, with permissions and model shown as labelled chips. The chat action icons were redrawn, and the + button now opens the file picker directly; attach the current diff from the command palette.
- On macOS the window controls now sit centred in the 44 px header next to the sidebar, and the sidebar border runs the full height of the window.

- Removed the Automations section and its scheduling backend, settings toggle, and sidebar entry.
- Fixed horizontal scrollbar jumps and overscroll bounce in the Jira Tasks toolbar, Jira board, tabs, status bar, and scrollable panels across the app.
- Improved Git Source Control error handling and recovery: commit hooks, push rejections, remote hooks, index lock conflicts, missing commit identity, partial Commit & Push failures, and unborn-branch unstaging now report full diagnostic output with dismissible error banners and targeted recovery actions instead of generic failures.

- Subagents can be opened from the chat while they work: their steps update live, with the prompt, current state, duration, tokens and the result. A subagent waiting for approval is marked in the chat, and its approval card names the subagent. Codex subagent steps no longer mix into the main chat.
- The panel above the composer now lists running subagents and background commands next to orchestration workers, and Claude background tasks can be stopped from there or from the subagent view.
- Claude background commands and subagents keep running after the turn ends. When they finish, Claude's follow-up appears as its own turn instead of being attached to your next message, and a late reply can no longer end the next turn early.
- Long agent replies and command output stream with less overhead: Soviff saves streamed text in batches and caps live output at 64 KB.
- The workers panel loads only the workers of the open chat and refreshes less often while agents are busy.
- Fixed: pressing Esc to close a subagent view no longer stops the running agent.
- Codex commands that keep running after the turn ends, such as dev servers and watchers, stay in the chat as background commands with live output. They appear in the panel above the composer and can be stopped from there.
- Codex subagents started by newer Codex versions now open as subagent cards with live steps and the result. Codex shell commands show without the `zsh -lc` wrapper, and the current step of a Codex plan is highlighted.
- Antigravity tool calls now use the same cards as Codex and Claude: file reads, commands with output and exit code, file edits as diff cards with only the changed lines, web searches and plans. Command and file-edit approvals look like the other agents' approvals.

- Rebuilt Settings → macOS Permissions with per-permission status badges, request/open actions for all 9 macOS privacy categories, and focus refresh, removing the legacy tool permission rule editor from that page.
- Streamlined Settings by merging single-item sections into existing ones: Rebuild search index and Export diagnostics moved to General → Maintenance, Agent dashboard and Show automations button moved to Appearance → Sidebar, Task sources moved to Integrations, Retry transient errors moved to Agents, and Reset onboarding moved to Onboarding checklist. Removed redundant terminal account-switch policies, external browser home/search settings, comma-separated workspace statuses, the GitHub API budget row, and unused backend settings fields.
- Provider accounts now start sign-in directly from Settings. A new Codex account becomes active after verification. Claude keeps the current selection and can copy a sign-in link for a private browser window. Chat and Settings share pending sign-ins, including Google's callback code.
- Antigravity account settings support Google accounts, Gemini Enterprise, Gemini API keys and Google Agent Platform credentials.
- Antigravity sign-in on macOS now recognizes Google OAuth credentials stored without an ID token. The chat refreshes its sign-in state automatically.
- Antigravity chats offer sign-in when authorization expires. A failed sign-in shows a short retry message, and an invalid old login no longer blocks signing in again.
- Antigravity quota percentages refresh automatically after sign-in.
- When a quota check detects that Antigravity is signed out, Soviff rechecks open chats and shows sign-in for chats that need it.

- The chat sign-in menu opens the provider’s other sign-in methods. Closing a pointer-opened menu no longer leaves a keyboard focus ring on its button.

- Chat shows provider sign-in actions above the composer and keeps the last discovered model list and reasoning levels across restarts. On first launch, Codex, Claude Code and Antigravity also offer a starter model list before sign-in.

- Tasks remembers the selected source. In Jira, browse a list or board, filter by status or sprint, save views, and choose which list columns to show. Create issues and use the preview to edit fields, add comments, change status, or copy the issue key, URL, branch name, or prompt.
- Run separate chats in the same workspace at the same time. Follow-up messages still queue within the chat that is running.
- Settings → Integrations is rebuilt. GitHub and GitLab cards show the CLI status with install, sign-in and re-check actions that work, and Jira supports several sites, each with its own access test and disconnect. Onboarding uses the same cards.
- Claude usage limits are read from the account's OAuth usage, including the monthly window and extra usage.
- Projects in the sidebar can be dragged as a whole block with their workspaces, with an insertion line showing where they will land.
- The chat question rail opens a filterable list on hover when there are more questions than fit, jumping to a question no longer snaps the chat back to the bottom, and a slow history load shows a delayed spinner instead of a loading screen.

- PDF previews keep rendering pages and selectable text during fast scrolling. Zoomed images pan with the scroll wheel or trackpad.
- Scrolling in the file editor no longer stutters on macOS: a chat style rule no longer forces the whole window to restyle on every change, and trackpad swipes no longer jump when mistaken for mouse wheel notches.

- Added dedicated trash and delete actions for untracked files and folders in Source Control, Tab and Right Arrow completion of prompt suggestions, and Russian layout fixes across Settings and Agents.
- The bell opens Activity. Open the Activity Inbox from the sidebar filters to select multiple items, filter unread items or status, search, mark items read, clear them and handle approvals while staying in the workspace.
- Reworked the Git Graph tab with continuous SVG swimlanes, branch and tag badges, internal ref exclusion, incremental loading, keyboard navigation, commit context actions (including creating a branch at any commit), and a side commit inspector showing full commit messages, parent links, and changed files with diff stats.
- Clicking a workspace in the sidebar no longer resets its displayed last-activity time to "now", and empty workspaces showing the Welcome screen hide the unused `+` and `...` tab bar buttons.
- Fixed Agent Session History scope toggle hover overlap and eliminated scrollbar-drag lag on large "All" session lists via async virtualization, lazy menus/details, and memoized rows.
- Fixed workspace removal dialog translations, split-button sizing and hover outlines, and workspace lifecycle edge cases (force-deleting missing/prunable or submodule worktrees, offline base fallback, cancellable worktree creation, tab layout cleanup on removal, and fallback navigation when deleting the active workspace).
- Fixed context menu issues across the app, including keyboard selection in usage-limit menus, Explorer inline input focus preservation and search-result menus, Dashboard PR/MR status filter matching, Workspace Board card menus, URL safety in link menus, and missing Russian translations.

- Double-click a workspace tab to rename it inline while keeping its icon visible. Chat tab renames persist to the thread title across reloads, reject empty names, and clear stale tab overrides; preview editor tabs still promote on double-click first.
- Chat turns read clearly while an agent works and after it stops. A timer shows how long the agent has been working. Click the duration to expand tools, reasoning and interim replies when available. Failed and interrupted turns keep their status. A spinner line shows the current step, including live reasoning. Provider retries appear as a warning with the attempt count and cause. Turn failures use plain sentences with Details, Sign in, Install or Continue where they apply, and the usage-limit card says when the agent is back. Changed files appear as a summary card with per-file diffs. Queued messages, approval prompts and worker mail share one layout. Tool calls, failed commands and finished reasoning between them collapse into one run such as "Read 2 files and ran 3 commands · 1 failed"; empty reasoning steps are hidden, and Codex commands that only read, search or list files are summarized as such. File edits inside a run open as diff cards with line numbers, gaps between hunks and a copy button, and runs with 50 or more rows draw only what is on screen. Plan reviews offer Approve plan and Keep planning.
- Attach any file to a chat message, including videos, PDFs and large text files, by picking, dropping or pasting it. Files up to 50 MB are saved in Soviff's app data and sent to the agent as a path; PNG, JPEG, GIF and WebP images up to 5 MB are still sent inline. A message can be sent with attachments alone.
- Working agents show the same spinning ring in workspace tabs and sidebar chat rows.
- Source Control, diffs and the file tree now pick up Git changes made outside the workspace checkout: commits, fetches, pushes and branch moves done from the main checkout or another worktree update ahead/behind counts and HEAD for linked worktrees. Soviff also rechecks the open repository every minute and when its window regains focus, and checks large repositories less often so slow `git status` runs do not pile up.

- Codex Usage shows the active account's saved reset count, including zero, below its quota windows. When a reset is available, the card shows the next expiration and a Reset now button. You can also redeem a reset from a chat that hit its limit, skip future confirmations, and retry unfinished attempts after reopening Soviff.

- Click a file link in chat to open it, use the system default app, reveal it in the file manager, or copy its path. Web links offer browser actions and URL copying. Modifier-click opens directly, and Settings → Browser controls plain and middle clicks in terminals and chats. Open file displays screenshots in an image tab, opens text at its line in the editor, and reveals application bundles in Finder. Files linked outside a registered workspace open in a read-only tab.

- Chat actions sit together at the right edge. Completed replies show their timestamp on hover and retain file change summaries. File links on macOS fall back to the system text editor if the configured editor cannot open them. Session imports and terminal resumes use the original checkout unless the user explicitly imports elsewhere.

- Hand off to agent opens a dialog: pick the agent with its model and effort, choose Latest status (recommended) or Full transcript, and start the new session. Soviff saves the chat record to its app data and gives the new agent a recent excerpt plus the record path, or asks it to read the whole record, with instructions to check the workspace and continue where the previous session stopped.
- Usage limits from every agent show a single limit card with a reset time. Claude's synthetic "You've hit your limit" reply no longer appears as an answer, "5-hour limit reached ∙ resets 3am" is recognised, and Codex no longer adds a duplicate raw error and reads "try again at 3:05 PM" as the reset time. The card says "back at".
- The latest prompt in a chat moves to the top of the view with room below it, so a short failed turn no longer sits flush against the composer, and the Jump to latest arrow hides once the chat is at the end even after the layout changes.

- Antigravity chats work again with Antigravity 1.5.24, which renamed its permission modes. Soviff now picks a mode the agent actually advertises instead of sending the old `yolo` and `auto_edit` values, Antigravity reports its quota as a "⚠ Individual quota reached… Resets in 2h57m22s" reply rather than an error; Soviff now turns that reply into the usage-limit card with the exact reset time instead of showing it as an answer. The card menu offers Hand off to agent, Show details with a collapsible Details block, Copy error and Auto-continue settings.

- Rebuilt the native chat experience and multi-provider agentic loop: unified approvals, plan reviews (`ExitPlanMode`), and multi-question prompts with keyboard shortcuts, deny-with-feedback, and collapse-to-strip; a collapsible message queue supporting pause/resume, steer/interrupt delivery, drag reorder, inline editing, Send All, and returned-card retries; a seamlessly joined Usage Limit card with live countdown, one-click account switching (which evicts off-account processes and resumes waiting turns), and auto-continue toggles; a floating bottom-center worker dock with animated activity dots, inline worker approvals, Stop/Clear Failed actions, and coordinator breadcrumbs; and richer CLI action rendering with inline unified diffs, ANSI-stripped expandable outputs, MCP input/output inspection, web search results, live working timers, and a subagent bottom sheet.

- Reopening Soviff returns to the last screen in the main window, including the selected Settings section. Workspaces reopen with the last active tab, and explicit links open their own destination.

- Settings adds breadcrumb navigation, keyboard search with results that jump to individual controls, and grouped preferences. Configure preview tabs, Ctrl+Tab order, pinned-tab confirmation, and diff whitespace. The Terminal pane previews theme and font changes and adds contrast, bright text, and inline image controls.

- Add projects from the workspace sidebar with Browse folder, Clone from URL, or Create new project. Successful clones open automatically. Projects allow Codex, Claude, and Antigravity to load agent settings by default, including projects saved before folder trust was introduced. Choose Let agents ask in Project Settings to review folder trust when an agent starts.
- Open workspace actions from the entire sidebar card or with Shift+F10. Remove a project from its primary workspace, organize projects into groups, or set a workspace's parent. Workspace options can group cards by project, status or review, and sort by agent activity.

- Install Codex, Claude Code, and Antigravity from Settings → Agents. Soviff shows download progress, keeps its own copies up to date, and can retry a cancelled or failed installation.

- Sign in to Codex, Claude, and Antigravity from AI Provider Accounts without opening a workspace. Check the connection, switch between saved profiles, and refresh rate limits for the active account. Account cards show the email, plan, and organization when provided by the CLI.
- Install `soviff-orchestration` for the active agent profiles, configure nested worker depth and automatic closing, and inspect, keep, or close worker chats from the coordinator’s worker menu.
- Save or cancel new MCP servers and permission rules explicitly. Open session search in the workspace sidebar from Settings.

- Chats reopen with their saved draft, including model and permission settings, without blanking the workspace.

- Settings detects installed coding agents and lets you choose their launch defaults in place. Direct API-key connections have been removed. Click Used or Remaining in the status bar to compare quotas, switch detail levels, refresh limits or open account settings.

- The workspace sidebar lists only chats that are open as tabs. Closing a chat tab removes its row, and selecting a workspace no longer reopens a closed chat.
- Right-click any open chat in the sidebar for workspace actions, including sleep, unread status, notifications, pinning, and project groups. Rename, archive, and delete are under Chat. Handing off an empty chat opens a new chat with the selected agent without sending a message. Open in also works for folder workspaces.
- Clicking Projects in the workspace view opens the current workspace's group and highlights its card, including in Pinned. Workspace board opens below the tab bar, and clicking a tab or a workspace panel switches to it. Compact cards show the project badge, workspace name, and open agent chats. Drop cards into Pinned without changing their status, move them between columns, or reorder them in Manual order. Use the column's plus button to create a workspace in that status, and use board settings to edit statuses and their appearance. The horizontal scrollbar stays visible when columns overflow.
- Agent dashboard shows child agent names and statuses from saved runs, and its totals respect the idle-agent filter.
- Expanded rows in Agent Session History stay within the panel, however long their messages or paths are. Rows show the latest turn, message count, age and model, the current-workspace and workspace chips, and an expand control. Details show the first prompt with a copy button, the latest turns, and the workspace.
- File diffs show one line-number column in the inline view and mark removed lines in the gutter. The header shows the full file path with "(diff)", "(staged diff)", "(branch diff)" or "(commit diff)", and diff tabs carry the same suffix. Unchanged regions are no longer collapsed by default. Hunk actions moved to the "…" menu. Source Control section chevrons sit before the section name.

- Session History opens existing conversations in their original project and workspace. A local transcript from an unregistered checkout can reopen that checkout, including a linked worktree. History rows expand in place with recent messages and a shortcut back to the conversation. History restores the previous pane for recently closed chat tabs, including after a restart. Search covers user and assistant messages in local transcripts. The selected scope, grouping, filters and sort order persist.

- Explorer searches file names and file contents across the workspace, with regular expressions and include/exclude patterns. The Contents tab shows a search hint until you enter a query. The right sidebar supports a horizontal or vertical activity bar. Source Control keeps its scope selector in view, shows branch divergence, and supports staging, unstaging or discarding a folder selection. Committed on Branch uses the branch tip as its endpoint. Expand a submodule to review its changed files, stage inside its own index or inspect its recorded commit.

- Working files open in an editable, single-column diff. The entire text remains scrollable around the first change. Edit a file on its own or in View all. Save with Cmd/Ctrl+S or switch to side-by-side in the toolbar. File tabs and diffs share edits, flag external changes and prompt before closing the last unsaved copy. Staged and historical diffs show the recorded revision.

- Ports moved from the right sidebar to the status bar. The ports popover groups listeners by workspace, keeps external ports collapsed, and can open, copy or stop a workspace port.

- The right side of the status bar uses compact controls for Keep computer awake, Resource Manager and Ports. Resource Manager opens a tabbed view with a memory breakdown, sortable workspace and session rows, a PTY inventory, and workspace disk scanning and cleanup. Activity appears when agents are working or need attention.

- The new tab menu has a search field for agents, files and URLs, a row of terminal, browser and Markdown actions, and the list of agents. Saved Antigravity configurations show the Antigravity icon.

- A new chat shows a short introduction for the selected agent instead of an empty pane.

- Scroll containers reserve space for the scrollbar and stop at their vertical edges without bouncing. Wide chat tables use the shared scrollbar style and stop at their horizontal edges while allowing vertical scrolling through the transcript.
- Sidebar dividers follow the pointer during a drag and save their new width when released.

- Source Control remembers the comparison branch for each project and supports a separate target in a linked worktree. A Git setting can follow the tracked upstream. Choose All changes, Uncommitted or a commit, then filter the files or switch between tree and list. Right-click a changed file to copy its path or reveal it in the explorer. Git Graph searches older history, opens changed files, copies full commit messages and can explain a commit in a new chat. Fetch, pull, sync and rebase are available from the Git menu. During a paused rebase, resolve and stage the conflicts to continue, or abort to return to the branch.

- Compact model menus in chat and new tabs use text buttons for reasoning effort. The chat picker highlights the current and default models, keeps search results at a stable height and shows searchable descriptions on hover. Antigravity uses a saved choice or the provider's default and refreshes incomplete catalogs only for the open picker. Claude and Codex put older entries under More models and include them in search. Queued messages retain the selected model and reasoning effort when a turn starts streaming. Dictation inserts text at the cursor. The chat toolbar can hand off the conversation to another agent in a new chat, continue in a terminal, open a second pane or change the reading width.

- Workspace forms and filters use themed, keyboard-accessible controls. Stats & Usage offers provider and period menus, and the automation editor groups the session choices together.

- Pinned workspaces keep their children nested in the sidebar. Use the child count to fold the family, or choose Sleep → With Descendants to put the whole family to sleep.

- The desktop app loads the code editor, diagram renderer and PDF viewer on demand. The local API creates chats in an existing workspace with `chat/create`.

- Idle terminal tabs keep numbered titles such as `Terminal 1`. Solarized uses its full ANSI palette in both light and dark terminals.

- Terminal search supports regex and case-sensitive matches. File tabs have a compact path header and Markdown view switcher. Rich Markdown supports table controls and review notes. Browser tabs show workspace servers, recent addresses and page zoom controls.

- Jump shows recent sessions, agent icons and project filters. New Workspace offers connected task sources alongside branches and names. Cleanup groups workspaces by local changes and deletion blockers. Delete Worktree opens a review of the selected checkout from the command palette.

- Question cards on the agent dashboard open the chat to answer. Stats & Usage shows `n/a` for unpriced usage. Settings links and search scroll to their destination without outlining entire sections. Opening Settings from the usage menu passes focus away from the status bar.

- Activity previews events beside the inbox. The agent and workspace boards show status lanes, Tasks and Automations share compact list controls, and the Runs tab shows history across automations. Stats & Usage groups provider totals, charts and recent sessions into cards.

- Source Control includes untracked text files in the fork-point totals. Review links open the requested revision in a workspace diff tab. Narrow diff panes open inline with the file tree collapsed and file actions on one line. Choose a new or existing chat from the Fix dialog to send failed check logs.

- Settings opens on General. Find workspace defaults and the Soviff CLI there, manage each coding agent in one place, and inspect configuration errors alongside the project’s YAML.

- Workspace tabs show chat agents and their status. Move tabs between split panes from the tab menu, or search for a file or agent in an empty pane. Restarting restores the focused tab, and workspace setup leaves the startup chat selected.

- Chat now groups tool activity in the transcript, keeps agent questions above the prompt until you submit an answer, and lets you jump between messages using the right-hand rail. Use the turn menu to rewind or fork, or type `/handoff` to choose another agent.

- The chat composer adapts to narrow panes with a More menu. Select a model, reasoning level and permissions, attach files, and insert workspace skills directly in the prompt.

- Drag a workspace tab to any edge of a pane to split it on that side, or to the center of another pane to move it there. Workspace tabs now share the window title bar with navigation history. Opening and closing the left sidebar keeps its title bar controls and the start of the tab strip at the same horizontal positions, including after resizing the sidebar. Back and Forward stay centered with a 12 px gap before the divider at every sidebar width. Sidebar toggles use the same icon style and alignment in both positions. The sidebar contains Search, Tasks and the project tree. Projects can be grouped, hidden and given custom icons.

- System appearance follows the OS from the first paint.

### Fixed

- On Windows, Ctrl+C in a terminal copies the selected text and interrupts the program when nothing is selected. Ctrl+Shift+C copies, and Ctrl+V and Ctrl+Shift+V paste.
- A terminal tab that prints a lot of output in the background keeps its history when you return to it. It used to keep only the last 128 KB.
- In the Russian interface, terminals show Restart after the shell exits, and cloning a repository continues to the next step.
- An open file diff follows its file when it is staged, unstaged or committed in Git, by an agent or in a terminal, instead of showing "No changes". After a commit the tab shows the same changes in the new commit.
- Sending a message shows it right away. The restore point for Undo turn is saved in the background while the agent starts, and the agent begins once it is ready.
- Text from the agent reaches the chat up to 60 ms sooner.
- Chat answers appear evenly by whole words that fade in, and the feed glides to new lines instead of jumping. Bold text and inline code are formatted while they are still being written. Tables show up row by row, without their source flashing first.
- Imported empty chats named "Codex Chat", "Claude Chat" or "Antigravity Chat" take their title from the first message.
- Markdown headings, inline code and tables are highlighted correctly in the editor and diffs in every theme.
- Selecting text no longer shifts the rest of the line by a pixel, and the selection uses the theme color.
- The Create PR and Create MR dialog keeps its layout when opened from a workspace.
- Selected filters in Clean up workspaces are translated.
- Issue and Jira field dialogs open at their full height and no longer jump when comments or fields load.
- Dates on workspace board cards line up on the right, and the dot next to the selected menu item is centered.
- Refresh and Filters buttons look the same and sit in the same place in Tasks, Agents and Skills. The board uses the same Filters button.
- Refreshing the model list in team settings shows progress.
- Switching the provider or period in Stats & Usage keeps the current numbers on screen until the new ones load. Reviews, issues, the Git graph, file search and other lists do the same when you change a filter or search.
- Loading messages appear only when loading takes longer than a moment, so they no longer flash.
- Git recognizes a paused `git am` and can abort it. Skip moves past a commit that is empty or no longer needed during a rebase, cherry-pick, revert or `git am`.
- A cherry-pick or revert of several commits stays visible until the last commit, even if you commit in the terminal partway through.
- Files outside a conflict can be discarded and restored with Undo while the conflict is unresolved.
- The Git panel opens in repositories with tens of thousands of new files. It shows 5,000 of them, starting with small folders, and says how many are hidden.
- Force Push with Lease stays available after several amends, new commits or a squash. It is offered only if your branch already contained everything on the remote.
- Sync keeps local merge commits. If the branch has any that are not on the remote, Soviff merges the remote changes instead of rebasing.
- Discarding a file no longer deletes ignored files from a folder that took its place. Soviff asks you to move the folder first.
- Discarding a new file marked with `git add -N` removes it instead of leaving it empty, and Undo brings it back.
- Stage all no longer adds worktrees located inside the repository, and they no longer appear in Changes.
- Removing a workspace whose folder is missing no longer makes Git forget worktrees on a disconnected disk.
- An interrupted Git operation no longer leaves the repository locked. Checkout, pull, rebase and merge get up to five minutes on large repositories.
- Team, Business and Enterprise plans show the limits they have. Codex shows the monthly seat cap and workspace credits, Claude shows spend for the month, and the plan name stays visible when there are no limit windows.
- Live Codex updates no longer drop the other limit window or mix in another model's quota, and live Claude updates no longer clear the plan.
- Accounts that share an email show the organization in the usage menu.
- API key and cloud provider sign-ins get a clear message instead of a failed usage update.
- Agent rules for files now apply to Codex edits, which previously went through in Full access. If an agent does not name the files it wants to change, Soviff asks first.
- Agent rules for commands now see through `sudo`, `env`, `timeout`, `xargs`, `eval`, shell wrappers, conditions and line continuations.
- Switching a Claude Code chat to narrower access while a background task is running no longer leaves the wider access in place. Soviff asks you to stop the task first.
- Always allow on an edit of several files covers exactly those files. A later edit that adds another file asks again.
- Switching accounts no longer continues chats whose usage limit reset more than a day ago, and automatic continuation keeps the chat's effort and speed.
- Limit reset times given in milliseconds, days or several units are read correctly.
- Messages with only a file attached can be sent.
- Quitting no longer loses a worker report waiting in the queue. Retried reports keep their sender, and messages returned to the queue keep their order.
- Codex subagents no longer stay in progress forever after the main agent finishes first or Codex exits. Cards that were already stuck close the next time Soviff starts.
- Chats with many subagents no longer inflate the local database. Soviff stores only the latest progress update of each subagent.
- Steps of subagents started by other Codex subagents appear in the parent subagent's card instead of piling up in memory.
- Stopping a turn with many running subagents no longer drops the connection and reloads the window's data.
- The agent list refreshes at most once a second while tools run, which lowers CPU use with many parallel chats.
- Agent task complete notifications also cover failed agent turns and failed workspace setup.
- Modified settings lists the default agent, source control group order and review settings, and each can be reset.
- Settings search scrolls to App updates and Update mode when the interface is in Russian.
- Row actions in the activity inbox no longer cover the event description on hover.
- Deleting a team no longer closes the editor of a team you started creating right after.
- The timer in a chat and on the agent dashboard starts with the agent's first output instead of the sent message. Until then the chat shows “Sending to” with the agent's name.
- Russian covers folder staging hints, board status icons and colors, Codex reset messages and terminal connection states.
- If Soviff cannot start on macOS, it explains why instead of closing without a message. Reopening it right after quitting waits for the previous copy to finish.
- First-run setup detects agents installed while it is open, no longer reports slow CLIs as missing and does not flash before projects load. Holding ⌘Enter no longer skips steps.
- Files and diffs show their final syntax colors right after opening and while scrolling. Previously the colors arrived only after scrolling stopped.
- The caret no longer jumps up and down in an empty message field. The placeholder and typed text share the same size and position.
- On macOS, the caret is visible in the message field of long chats.
- Closing a chat tab shows the next chat at once, without an empty frame or a wrong placeholder.
- Switching between Home, chats and other screens no longer shifts and fades the whole window.
- The window opens in the color of your theme instead of flashing black.
- The selected or hovered row in the Files and Git panels no longer covers the scrollbar on macOS.
- Requesting microphone or camera access in Settings no longer closes the app on macOS.
- Very long chat responses with many tables and formulas stream smoothly.
- Chat responses typeset formulas written as `\(…\)` and `\[…\]`. Single-line `$$…$$` formulas appear as centered blocks, and unfinished formulas no longer flash red while a response streams.
- Scrolling PDFs quickly no longer flashes black areas over pages, and fast scrolling through them is smoother.
- Usage limits that could not be read show a warning next to the provider. Open the limits to see what the agent reported. The error no longer pops up as a notification.
- Asking a team coordinator a question after its run finishes keeps the workers, reports and retry actions in the panel.
- Team workers keep their report when you write to them mid-task or when the agent adds formatting to the result line.
- Retrying a team review checks the current files, so an edit made during the first review no longer blocks approval.
- Stopping a team frees its slot and workspace even when a worker takes more than five seconds to stop.
- Source Control and sidebar line counts keep updating while an agent writes files without pausing. Edits made during a refresh no longer replace the panel with an error.
- Writing build output to ignored folders no longer triggers a full Git status, and each file change starts fewer Git processes.
- Long chats save new activity faster once their event history reaches the retention limit.
- Claude chats no longer stop when a tool returns more than 8 MB in one message.
- A delayed project switch can no longer replace a newer selection in recent projects. Chat reading position stays anchored when resizing the window.
- Opening a modified file diff avoids a full checkout scan. Git reuses line counts for unchanged untracked files and stops scanning when the view cancels a request.
- File search waits for a pause in typing or Enter before scanning. Explorer and Source Control reuse file lists and counts while you navigate and type.
- Large diffs create stage and unstage buttons only for visible hunks and keep them clear of the scrollbar.
- Split chats follow new messages and tool updates immediately, including when another pane has focus. Scrolling up pauses following until you return to the bottom or send a message.
- Typing a draft leaves the chat history in place. Streaming updates skip unchanged message rows, unrelated chats, tabs and workspace panels.
- A failed team assignment can continue with an explicit clarification in its own chat. Link a completed replacement to move pending dependencies and retire duplicate stages without losing the failed attempt. Provider refusals no longer offer an unchanged retry in the team panel.
- Worker requests show the command and decision buttons together. You can switch between pending requests and bring deferred requests back to the panel.
- Follow-up reviews can reuse the same reviewer chat. Workers receive a short summary of prerequisite results from other chats. Run statistics now distinguish uncached input and chat reuse.
- Worker lists, task panels, suggestions and other scrollable views stop at their edges without rubber-banding.
- Split dividers now resize panes directly during a drag and save the layout once on release. Press Escape to cancel the resize.
- Dragging a split divider no longer selects text in the adjacent chat.
- Narrow split panes keep the active tab and its close button in view. Other tabs and Split right are available in Pane actions. Chat controls, long messages and worker review counts adapt to each pane's width.
- Chat messages stay aligned as text wraps when resizing split panes or sidebars. The latest message stays at the bottom, and widening a pane no longer makes its text column narrower.
- Asynchronous questions in agent chats now offer selectable answers and free text. Replies reach the active turn in the chat that asked, including team worker chats.
- Team coordinators get instructions for their saved team and can queue dependent assignments directly with `worker-start --deps`. The CLI now supports `help`, `--help` and `orchestration run-show`.
- Agent shells and terminals can use the bundled `rg` when available, with user-installed tools taking priority.
- The Projects filter menu fits its labels and uses the available space above the status bar. Short windows keep the menu scrollable, and menus stop at their edges without bouncing.
- Fast trackpad swipes in files and single-file diffs on macOS now follow the gesture through direction changes. Mouse wheel notches still scroll smoothly.
- Long project, branch and settings lists now scroll within the available space. Menus and submenus stay clear of the status bar and adjust when the window resizes.
- Chat shows a single error when the provider reports the same model refusal twice. The original message remains available in Details, including in older chats.
- The model picker uses the local agent’s catalog and ignores defaults missing from that list. You can refresh the catalog and choose a different model without losing your draft. Saved results are labelled and disabled when the live list is unavailable.
- Chats stay at the latest message as streamed replies, tools and panels change height. Scrolling up keeps your place until you return to the bottom or send a message.
- Opening a database from an early Teams build now restores the workers panel and lets coordinators start and queue workers without recreating the team or chat.

- Chat replies show file citations as links and keep memory sources in a collapsible list. Links to files such as `README.md:2` and line ranges in local file URLs open at the requested line.
- Text, resource links and images in multipart replies stay together when a chat reopens. Supported inline images open in the chat gallery.
- Chat tables use the available width, preserve column alignment and scroll horizontally inside the message. Inline code, links and line breaks stay in their cells, including when a table spans consecutive parts of an agent reply.
- Find in chat returns focus when closed, remembers the query and steps through each occurrence, including text across Markdown formatting and review file names. Searches with no results keep the current reading position.
- A literal `[output truncated]` line in a command no longer suppresses later output.
- Long chat replies keep their full text through streaming, completion, copying and reopening. The timeline keeps its position when the list grows past 50 rows.
- Editing or rewinding a message restores its own attachments and offers to recover the displaced draft. History actions wait for the full message, and another rewind or fork works after a rewind.
- Find in chat matches Cyrillic text across history pages, skips internal field names and reveals matches in grouped reasoning and long command output.
- Declined commands have a distinct status. File reads stream their output, failed file edits and plan updates show their errors, and multiline warnings appear during generation.

- The shortcut search hint fits in Russian. Trackpad scrolling in the macOS editor responds directly to small gestures and keeps momentum through short pauses.
- Terminal settings now save ligatures, preview the cursor, use distinct font weights and show a light palette in Light mode. Color overrides report invalid entries, and theme import reads nested YAML colors and Ghostty settings on macOS.
- Clearing shell arguments starts new terminals without the login flag. Right-click paste preserves the clipboard when copy on select is enabled.
- Chat names accept up to 200 Unicode characters, including Cyrillic letters and emoji. Sleeping workspaces show a Wake button in place of the composer and keep your draft ready when you return.
- Edit Workspace Details now uses the app theme, supports emoji search in the interface language and lists board statuses by name. The workspace emoji appears next to each open session in the sidebar. Removing a linked task or review keeps the remaining links intact.
- Scrolling past either end of Git Graph, commit details, history or comparison branches on macOS no longer pulls the content away from the edge.
- Git Graph waits for the current branch and HEAD to refresh before enabling checkout, branch creation, cherry-pick or revert on a cached search result.
- When a matching remote branch exists, the Git panel offers to track it without pushing or merging. It detects branches fetched outside Soviff and lets you choose between matching remotes.
- Git checks the selected branch and remote before pulling, syncing or rebasing. Pending confirmations respect the original checkout. Switching to a branch with the same name as a tag works again.
- The new workspace agent picker now includes Antigravity when it is installed and enabled.
- Marking a chat read or unread and muting its notifications now affects only that chat. A crossed-out bell shows which chats are muted. Workspace controls remain available in the workspace menu.
- New worktrees show the base branch they will use. Soviff only fetches updates to the base when enabled. Project settings now validate paths, branches, colors and images, and removing or renaming a sparse checkout preset persists.
- Project settings show modified values across all sections. Regular folders support instruction files and hide Git-only controls. Agent startup can follow soviff.yaml or use an explicit project preference. Setup approval reflects available commands and configuration errors.
- Rapid screen changes keep working when WebKit temporarily limits history updates.
- Rich Markdown now saves typed text. MDX and Markdown with HTML or front matter open in Source to protect their markup.
- Explorer updates open files after a rename or move and asks you to save pending edits first.
- Chat drafts retain large attachments across reloads. Files with matching names stay separate, and sending waits for attachments to finish loading.
- Git shows how many staged files a filter hides and asks before committing them.

- Jira keeps scrollbars clear of form controls, distinguishes fields with identical names and preserves unsaved edits when the window changes size.
- Issue actions and activity filters fit narrow panels. Bulk activity actions only affect selected events that match the current filters.
- Self-hosted GitLab projects use MR labels in the creation dialog and the Git sidebar.
- Jira search leaves room for its full hint and hides the keyboard shortcut in narrow views.
- A filtered file list no longer lets Stage Files add hidden changes. Late commit and message generation responses preserve newer draft text. If Git cannot refresh the checkout, retry before acting on stale data.
- Git distinguishes authentication failures from missing permissions. After a successful commit and failed push, the message identifies the local commit and shows the reason for the failure. Expand Git output for details.
- Git Graph keeps paginated results separate across searches, follows parents outside the current results and offers retries when history or files fail to load. A missing branch no longer silently shows unrelated history.

- Continue on the usage limit card no longer fails with "Thread is not paused" for chats that stopped on a limit without pausing, such as Antigravity; it sends a new continue turn instead.

- Long labels fit in the Antigravity terminal account-switch setting.
- Antigravity shows the reasoning effort levels supported by the selected model, including Extra high where available.
- Dragging a workspace tab out of the macOS tab bar shows the split preview immediately. Releasing the tab applies the split or move under the pointer.
- Project initials fit and stay centered in their sidebar icons.
- The rich Markdown editor writes to the file only after you type, paste or use a formatting control, so normalization never marks an untouched file as unsaved.
- Opening a Markdown file in the rich editor no longer marks it as unsaved. The rich editor no longer crashes the window when it opens before its view is ready.
- Confirmations for closing unsaved or pinned tabs, discarding files and deleting chats use an in-app dialog, so they work in the desktop window.
- The build pins Go 1.26.11. With Go 1.26.0, race-enabled Git tests on macOS could hang in a forked child before it ran `git`.

### Added

- Reply to an earlier prompt or answer with a quoted excerpt. The composer keeps your draft and attachments, and an arrow under each answer jumps to its beginning.

- Click an image in a chat to browse attachments and images in replies with the arrow keys. Zoom, pan, fit the image to the window, or copy it and its file path. Draft images open in a separate gallery.

- English and Russian interfaces follow the system language by default. Switch languages in Settings → Appearance.

- On macOS, the menu bar icon reopens Soviff, opens Settings or GitHub Releases, and offers Quit to leave terminal sessions running or Quit Completely to stop them.

- Soviff detects the existing Antigravity (`agy`) login during setup and when you return from signing in through the terminal. The detailed status bar groups quota windows by model family and shows one meter per agent. Open Usage to restore a hidden provider, even when all meters are hidden. The same switches are available by right-clicking the status bar. Hover over an agent in the usage menu to see each window’s consumption, reset time and last update. Refresh icons throughout the app spin until the operation finishes, including quick local checks.

- The status bar shows available agent updates. The update action runs the installed updater or offers a command to copy for package-manager installations.

- First-run setup includes light and dark previews, step navigation and a notification sound picker with a test alert. The sound menu stays anchored to its picker, and you can continue while a test notification is sending. If macOS blocks notifications, setup links directly to Soviff's notification settings and updates when permission changes. The project landing screen offers folder, clone, create and import actions.

- Sort workspaces by name, activity, or manual order in the sidebar. Create a child workspace from its parent’s menu, and rename, archive, or delete a chat from its row. Chat rows show the agent icon and compact model name.

- Preview a sample workspace with projects, worktrees, chats and pull requests, and compare its screens across themes and window sizes with `make parity`.

- Run `make parity PORT=7441 RUN=final` to capture all 33 workspace and settings screens in both themes at two window sizes.

- Run `make smoke-vite-dev` to verify that the workspace chat and Source Control panel open without browser errors on the development server.

- Browse Codex and Claude Code sessions saved on this Mac from the Sessions panel, alongside Soviff chats. Filter by workspace, project or all folders, open any session as a Soviff chat that continues the same agent session, or copy its resume command.

- Source Control shows the branch, pull request and change totals. Stage Files prepares changes for review. Cmd/Ctrl+Enter commits staged files, and Commit & Sync also synchronizes the branch. File actions are available on hover.

- Combined diffs grow to fit each file instead of scrolling inside a fixed box, and the editor and diff colors follow the Soviff theme. File content search works without ripgrep installed.

- Coordinate local Codex and Claude chats with the Soviff CLI. Assign tasks in child workspaces, receive worker reports in the coordinator chat, and open workers from the chat or Agent dashboard. Configure parallelism, permissions and the agent skill in Settings → Orchestration.

- Preview a localhost app from workspace ports or a browser tab. Use Annotate to attach an element’s HTML, selector and computed styles to a chat draft. External links open in the system browser.

- Set up theme, coding agents, permissions, notifications and integrations on first launch. Resume setup in Settings, open or create local projects, clone a repository in a terminal tab, or import several repositories as a named group.

- Review daily token usage, estimated cost by source, recent chats and provider quota windows in Settings → Stats & Usage. Save a usage card as a local PNG.

- Archive a workspace and restore its checkout later. Preview local changes before deleting workspaces, keep unmerged branches, and review or remove idle workspaces from Resource Manager and Settings.

- Schedule recurring agent chats in a new worktree or an existing workspace. Run a schedule on demand, pause it, and open the resulting chat from run history or Activity.

- Browse GitHub, GitLab, Linear and Jira tasks, start linked workspaces, and create issues. Create pull or merge requests from Git and follow CI in Tasks.

- Review agent activity across workspaces, answer approvals from the inbox or Agent dashboard, and move workspaces between status columns. Configure desktop notifications, sounds and focus suppression in Settings. The Dock badge shows unread activity.

- Monitor provider limits, listening ports and process resources in the status bar. Manage Codex and Claude profiles in Settings and keep the Mac awake on demand or while an agent works.

- Jump between workspace chats, terminals and projects with Command-J, open files by name or line with Command-P, and run workspace commands with Command-K.

- Edit workspace files in Monaco, compare changes made on disk, and switch between rich Markdown, source and preview. Auto save is available in General settings.
- Review workspace changes in a combined diff with a file tree, add notes to line ranges, and send a batch of notes to a workspace chat.

- Open, split and search workspace shell terminals. Running shells survive app restarts. Save terminal commands and chat prompts in Quick Commands, and launch trusted setup scripts and default terminal tabs from workspace configuration.

- Search long conversations, jump to a prompt from the message rail, edit queued follow-ups, and send a follow-up into the active turn with Steer.
- Rewind a conversation to a prompt, fork an answer into a split pane, or hand a summary to another agent. Rewind leaves working files in place.

- Explore and search workspace files, stage and publish changes, find listening ports, and reopen chats from the right sidebar. Discard asks for confirmation. File changes open in a diff tab.


- Search settings by name or description, link directly to a control, rebind keyboard shortcuts, and edit project setup scripts and worktree defaults.

- Organize a workspace into tab groups. Drag tabs to split panes, reopen closed tabs, and resume the saved layout and focused tab after restarting.

- Create a workspace with Cmd/Ctrl+N from a branch, name, or issue link. Review setup commands before running them, and start an agent chat with an optional first message.

- Browse chats by workspace in the sidebar. Pin active workspaces, reorder projects and cards, or select several workspaces to put them to sleep together.

- Projects and workspaces group chats by checkout. Existing chats are linked to their original working directories. Per-turn Git checkpoints are now opt-in.

- Switch between Workspaces and Settings from the customizable navigation rail. Resize the side panels or toggle them with Cmd/Ctrl+B and Cmd/Ctrl+Alt+B.
- The project tree and Source Control show the current workspace and branch. Each completed turn ends with its duration, changed files and a Review changes button.
- Rich GFM Markdown rendering in the conversation timeline and review comments (headings, ordered and task lists, tables, blockquotes, safe external links, and fenced code blocks with language headers and one-click copy).
- Timeline code blocks use a Shiki Web Worker pool with GitHub Dark and Light themes.
- Motion system with shared easing and duration tokens, animated height transitions for reasoning, tool groups, sidebar project lists, and Session disclosures, smooth sidebar and Session panel open/close transitions, View Transitions between screens, and rAF-paced smooth text streaming.

- Choose agent permissions for the next turn. New chats default to Full access. Existing Default and Read-only chats migrate to Ask.

- Streaming CLI sessions keep conversation context between turns, report tool activity and usage, and can resume after the app restarts.
- Opening a thread link selects its repository. Back and Forward restore the selected thread across repositories.

- Turn summaries show the saved file and line counts. Open a turn to review its additions and deletions in either layout.
- Thread totals follow completed, active turns. Working tree shows local edits, including changes made outside a thread. Review navigation keeps its comparison and the application event stream open.
- Discard a file or hunk in Review or the Changes dock and undo it from the notification. Stage and unstage actions also offer Undo. Each Undo notification closes after five seconds. Old checkpoint and discard refs expire after 30 days.
- Attach project files with `@`, diffs, review comments, and images supported by the selected provider. The composer shows provider capabilities, live usage and the server queue. The server enforces the 64 KB turn limit across the prompt and its attachments.
- Follow live tool groups, collapsed reasoning, plans and approval decisions in the timeline. Use Enter or Escape on an approval, save an allow rule, or retry a failed turn with its original attachments.
- Send line comments directly to an agent as a structured review attachment. The commit panel shows upstream divergence alongside fetch and history.
- Manage provider connections, permission rules, project instructions, MCP servers and background notifications in Settings, and inspect shortcuts from the command registry.

- Thread orchestrator with pure state transitions (`Decide`), SQLite-persisted message queue with auto-drain across turns, transient error retries, usage-limit classification with reset time, and server-side slash commands (`/plan`, `/compact`, `/review`, `/test`, `/commit-msg`, `/handoff`).
- Modular frontend state architecture using Zustand stores (`threads`, `workspace`, `review`, `settings`), TanStack Query caching, hash-based routing, a unified command registry driving the command palette, hotkeys, buttons, and native Wails menus, a single `features/git-index` staging module, server-persisted settings, and Vitest unit tests.
- Browse and search models from an installed agent in a conversation or in Settings. For Codex, choose the reasoning effort and speed reported by the selected model, with its own speed and usage description.
- A shared navigation rail, updated light and dark themes, and redesigned layouts for sessions, diffs, provider setup, and Git dialogs.

- Edit a range of working lines directly in the diff and stage just that correction for the next commit.

- Stage or unstage files and individual text hunks, review the staged diff, commit locally and push to a chosen Git remote and branch from Changes.

- Choose a checkout or worktree when starting a thread. The sidebar groups threads by status and project, and keeps finished worktrees in Done. Preview a changed file alongside the conversation or switch to Session and Terminal.
- Completed turns fold their reasoning and tool activity into an expandable duration and command count. Errors and approval requests stay visible.
- Before you send the first message, the thread shows whether it will run in your checkout or in a new worktree and names the source branch. Changes follows the active task into its worktree.
- New worktree branches take their names from the chat title, including titles written in Cyrillic.
- Open a folder, initialize Git when needed, and configure the first push remote in the app.
- Agent and Changes workspace tabs on the existing Go, Wails v3, and React stack.
- Codex CLI and Claude Code providers with existing CLI authentication and resumable sessions.
- Agent settings, persisted session history, progress events, and cancellation.
- Automatic change refresh after agent runs and editable follow-up tasks from review feedback.
- Harness integration tests and a browser smoke test covering the agent-to-review workflow.

- The native app and development build use the Soviff Dock icon. The development launcher prepares backend updates while the current window stays open.

- Standalone Wails v3 and React desktop Git review application.
- Local repository picker and recent repository list.
- Working, staged, and merge-base branch comparisons.
- Split and unified diffs. Both sides of a split diff stay visible with long lines. Scroll within a line to read the rest or turn on wrapping.
- Line comments, resolutions, overall summaries, and viewed-file fingerprints saved locally.
- One-click feedback copying and native Markdown export.
- Dark and light themes, file filtering, and keyboard shortcuts.
