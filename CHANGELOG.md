# Changelog

## [Unreleased]

### Changed

- Settings detects installed coding agents and lets you choose their launch defaults in place. Direct API-key connections have been removed. Click Used or Remaining in the status bar to compare quotas, switch detail levels, refresh limits or open account settings.

- The workspace sidebar lists only chats that are open as tabs. Closing a chat tab removes its row, and selecting a workspace no longer reopens a closed chat.
- Expanded rows in Agent Session History stay within the panel, however long their messages or paths are. Rows show the latest turn, message count, age and model, the current-workspace and workspace chips, and an expand control. Details show the first prompt with a copy button, the latest turns, and the workspace.
- File diffs show one line-number column in the inline view and mark removed lines in the gutter. The header shows the full file path with "(diff)", "(staged diff)", "(branch diff)" or "(commit diff)", and diff tabs carry the same suffix. Unchanged regions are no longer collapsed by default. Hunk actions moved to the "…" menu. Source Control section chevrons sit before the section name.

- Session History opens existing conversations in their original project and workspace. A local transcript from an unregistered checkout can reopen that checkout, including a linked worktree. History rows expand in place with recent messages and a shortcut back to the conversation. History restores the previous pane for recently closed chat tabs, including after a restart. Search covers user and assistant messages in local transcripts. The selected scope, grouping, filters and sort order persist.

- Explorer searches file names and file contents across the workspace, with regular expressions and include/exclude patterns. The Contents tab shows a search hint until you enter a query. The right sidebar supports a horizontal or vertical activity bar. Source Control keeps its scope selector in view, shows branch divergence, and supports staging, unstaging or discarding a folder selection. Committed on Branch uses the branch tip as its endpoint. Expand a submodule to review its changed files, stage inside its own index or inspect its recorded commit.

- Working files open in an editable, single-column diff. The entire text remains scrollable around the first change. Edit a file on its own or in View all. Save with Cmd/Ctrl+S or switch to side-by-side in the toolbar. File tabs and diffs share edits, flag external changes and prompt before closing the last unsaved copy. Staged and historical diffs show the recorded revision.

- Ports moved from the right sidebar to the status bar. The ports popover groups listeners by workspace, keeps external ports collapsed, and can open, copy or stop a workspace port.

- The new tab menu matches Orca: a search field for agents, files and URLs, a row of terminal, browser and Markdown actions, and the list of agents. Saved Antigravity configurations show the Antigravity icon.

- A new chat shows a short introduction for the selected agent instead of an empty pane.

- Scroll containers reserve space for the scrollbar and stop at their vertical edges without bouncing.

- Source Control remembers the comparison branch for each project and supports a separate target in a linked worktree. A Git setting can follow the tracked upstream. Choose All changes, Uncommitted or a commit, then filter the files or switch between tree and list. Right-click a changed file to copy its path or reveal it in the explorer. Git Graph searches older history, opens changed files, copies full commit messages and can explain a commit in a new chat. Fetch, pull, sync and rebase are available from the Git menu. During a paused rebase, resolve and stage the conflicts to continue, or abort to return to the branch.

- The chat model menu shows descriptions, searchable older models and the effort and speed options available for the selected model. On macOS the picker can discover the agent runtime already installed by Orca. Queued messages retain the selected model and reasoning effort when a turn starts streaming. Dictation inserts text at the cursor. The chat toolbar offers handoff, a terminal continuation, a second pane and reading width.

- Workspace forms and filters use themed, keyboard-accessible controls. Stats & Usage offers provider and period menus, and the automation editor groups the session choices together.

- Pinned workspaces keep their children nested in the sidebar. Use the child count to fold the family, or choose Sleep → With Descendants to put the whole family to sleep.

- The desktop app loads the code editor, diagram renderer and PDF viewer on demand. The local API creates chats in an existing workspace with `chat/create`.

- Idle terminal tabs keep numbered titles such as `Terminal 1`. Solarized uses its full ANSI palette in both light and dark terminals.

- Terminal search supports regex and case-sensitive matches. File tabs have a compact path header and Markdown view switcher. Rich Markdown supports table controls and review notes. Browser tabs show workspace servers, recent addresses and page zoom controls.

- Jump shows recent sessions, agent icons and project filters. New Workspace offers connected task sources alongside branches and names. Cleanup groups workspaces by local changes and deletion blockers. Delete Worktree opens a review of the selected checkout from the command palette.

- Question cards on the agent dashboard open the chat to answer. Stats & Usage shows `n/a` for unpriced usage. Opening a Settings section keeps the search field unfocused and reveals the selected navigation item when needed.

- Activity previews events beside the inbox. The agent and workspace boards show status lanes, Tasks and Automations share compact list controls, and the Runs tab shows history across automations. Stats & Usage groups provider totals, charts and recent sessions into cards.

- Source Control includes untracked text files in the fork-point totals. Review links open the requested revision in a workspace diff tab. Narrow diff panes open inline with the file tree collapsed and file actions on one line. Choose a new or existing chat from the Fix dialog to send failed check logs.

- Settings opens on General. Find workspace defaults and the Hunklo CLI there, manage each coding agent in one place, and inspect configuration errors alongside the project’s YAML.

- Workspace tabs show chat agents and their status. Move tabs between split panes from the tab menu, or search for a file or agent in an empty pane. Restarting restores the focused tab, and workspace setup leaves the startup chat selected.

- Chat now groups tool activity in the transcript, keeps agent questions above the prompt until you submit an answer, and lets you jump between messages using the right-hand rail. Use the turn menu to rewind or fork, or type `/handoff` to choose another agent.

- The chat composer adapts to narrow panes with a More menu. Select a model, reasoning level and permissions, attach files, and insert workspace skills directly in the prompt.

- Workspace tabs now share the window title bar with navigation history. The sidebar contains Search, Tasks, Automations and the project tree. Projects can be grouped, hidden and given custom icons. The footer opens settings, locates the active workspace and shows account usage when available.

- The desktop interface uses Geist and a neutral light and dark palette. System appearance follows the OS from the first paint.

### Fixed

- The rich Markdown editor writes to the file only after you type, paste or use a formatting control, so normalization never marks an untouched file as unsaved.
- Opening a Markdown file in the rich editor no longer marks it as unsaved. The rich editor no longer crashes the window when it opens before its view is ready.
- Confirmations for closing unsaved or pinned tabs, discarding files and deleting chats use an in-app dialog, so they work in the desktop window.
- The build pins Go 1.26.11. With Go 1.26.0, race-enabled Git tests on macOS could hang in a forked child before it ran `git`.

### Added

- Hunklo detects the existing Antigravity (`agy`) login during setup and when you return from signing in through the terminal. The detailed status bar groups quota windows by model family and shows one meter per agent. Hover over an agent in the usage menu to see each window’s consumption, reset time and last update. Refresh icons throughout the app spin until the operation finishes, including quick local checks.

- The status bar shows available agent updates. The update action runs the installed updater or offers a command to copy for package-manager installations.

- First-run setup includes light and dark previews, step navigation and a notification sound picker with a test alert. The project landing screen offers folder, clone, create and import actions.

- Sort workspaces by name, activity, or manual order in the sidebar. Create a child workspace from its parent’s menu, and rename, archive, or delete a chat from its row. Chat rows show the agent icon and compact model name.

- Preview a sample workspace with projects, worktrees, chats and pull requests, and compare its screens across themes and window sizes with `make parity`.

- Run `make parity PORT=7441 RUN=final` to capture all 33 workspace and settings screens in both themes at two window sizes.

- Run `make smoke-vite-dev` to verify that the workspace chat and Source Control panel open without browser errors on the development server.

- Browse Codex and Claude Code sessions saved on this Mac from the Sessions panel, alongside Hunklo chats. Filter by workspace, project or all folders, open any session as a Hunklo chat that continues the same agent session, or copy its resume command.

- Source Control shows the branch, pull request and change totals. Stage Files prepares changes for review. Cmd/Ctrl+Enter commits staged files, and Commit & Sync also synchronizes the branch. File actions are available on hover.

- Combined diffs grow to fit each file instead of scrolling inside a fixed box, and the editor and diff colors follow the Hunklo theme. File content search works without ripgrep installed.

- Coordinate local Codex and Claude chats with the Hunklo CLI. Assign tasks in child workspaces, receive worker reports in the coordinator chat, and open workers from the chat or Agent dashboard. Configure parallelism, permissions and the agent skill in Settings → Orchestration.

- Preview a localhost app from workspace ports or a browser tab. Use Annotate to attach an element’s HTML, selector and computed styles to a chat draft. External links open in the system browser.

- Set up theme, coding agents, permissions, notifications and integrations on first launch. Resume setup in Settings, open or create local projects, clone a repository in a terminal tab, or import several repositories as a named group.

- Review daily token usage, estimated cost by source, recent chats and provider quota windows in Settings → Stats & Usage. Save a usage card as a local PNG.

- Archive a workspace and restore its checkout later. Preview local changes before deleting workspaces, keep unmerged branches, and review or remove idle workspaces from Resource Manager and Settings.

- Schedule recurring agent chats in a new worktree or an existing workspace. Run a schedule on demand, pause it, and open the resulting chat from run history or Activity.

- Browse GitHub, GitLab, Linear and Jira tasks, start linked workspaces, and create issues. Open pull or merge requests from Source Control, follow CI in Checks, and send failed logs or unresolved review threads to a workspace chat.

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

- Choose agent permissions for the next turn. New chats default to Full access and ask for folder trust before launching a native agent. Existing Default and Read-only chats migrate to Ask.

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

- The native app and development build use the Hunklo Dock icon. The development launcher prepares backend updates while the current window stays open.

- Standalone Wails v3 and React desktop Git review application.
- Local repository picker and recent repository list.
- Working, staged, and merge-base branch comparisons.
- Split and unified diffs. Both sides of a split diff stay visible with long lines. Scroll within a line to read the rest or turn on wrapping.
- Line comments, resolutions, overall summaries, and viewed-file fingerprints saved locally.
- One-click feedback copying and native Markdown export.
- Dark and light themes, file filtering, and keyboard shortcuts.
