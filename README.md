# Hunklo

A local coding-agent harness and Git review app for macOS, built with Go, Wails v3.1 and React 19. Use the left navigation to switch between Agent, Changes, and Providers. Git review works without an account or external service.

Run from the project directory:

```sh
make dev
```

For everyday use, open **apps/desktop/build/bin/Hunklo.app** in Finder after running `make build` once. The app includes its frontend and backend. `make dev` opens a development app with Vite hot reload. When Go sources change, it prepares a replacement and reports when you can quit the development app with Cmd+Q to apply it. Closing the window keeps the session running. Click the Dock icon to show it again. Use `PORT=5177 make dev` to choose another frontend port.

## From project to push

1. Choose **Choose folder…** on first launch or press Cmd+O to switch projects. You can also enter a folder path. Opening a subfolder finds the repository root. For a folder without Git, choose **Initialize Git and open** to create a repository there. The title bar shows the selected folder and branch.
2. In **Agent**, choose a provider and model, describe the change and click **Send task**. A new task works in the selected checkout by default. Select **Use an isolated worktree** before sending to create a separate branch from the current commit.
3. Open **Changes** to see the files in the active task. Click the pencil on a working line, edit the range and choose **Save & stage**. Use **Commit & push** to inspect everything staged, enter a message and commit. If Git has no author configured, enter the name and email to use for that commit.
4. Select the remote and destination branch, then click **Push**. If this is the first push and the project has no remote, enter its name and URL under **Add remote**. The destination repository must already exist and your Git transport must have access to it.

## Work with an agent

1. Open **Providers**, or click **Configure providers** in the repository picker on first launch. Select an existing connection or use **Add connection** to create another profile.
2. For **Codex CLI** or **Claude Code**, click **Test connection** to check the executable and your current sign-in. The app looks in standard installation locations and accepts an absolute executable path. If you need to sign in, click **Sign in with Terminal**, complete the CLI login, then test again. macOS may request permission to open Terminal. **Copy command** also works in the browser preview. Open the model picker to see the catalog returned by the installed CLI. Keep **CLI default model** to use the CLI’s own selection. Save edits and click **Use in agent** to start a new conversation with this profile.
3. For an API connection, enter the base URL and credentials, then open the model picker to load the endpoint’s catalog. Search the results and select a model. A manual ID is available for custom deployments. OpenAI uses the Responses API, Anthropic uses Messages, and OpenAI-compatible profiles use Chat Completions. Presets include OpenRouter and local Ollama. Enter the base path including `/v1` and use HTTPS for remote endpoints. Compatible servers on localhost can run without a key. An environment variable becomes available for testing after you save the profile. Testing the model catalog does not send a prompt.
4. Search saved sessions with Cmd+K. Each session and the new-task composer keep their own local draft. Below the message box, open the model picker to load or refresh the current provider’s catalog and choose the model for the next turn. You can switch either in an existing conversation. When you switch providers, the current provider prepares a handoff summary for the new conversation. Describe the task and click **Send task** or press Cmd+Enter. Messages and tool activity appear in the conversation. CLI and API connections stream supported messages and tool activity during a turn. Continue a conversation by sending another message, or use **New session** to start a separate one.
5. Click **View diff** on a completed file edit to open its saved turn comparison. **Review working tree** in the sidebar opens the current checkout relative to HEAD. For an isolated thread, this is its own worktree. The file list updates as files change. Add comments or a summary, then return to **Agent** and click **Use review feedback** to prepare a follow-up task. You can edit the prepared message before sending it. **Ask agent** on a file adds its comparison and a patch excerpt to the current draft. **Attach current diff** in the composer performs the same action. Review the draft and send it when ready.

An isolated task keeps its branch and worktree across turns and app restarts. Task setup uses local Git and works with any remote configuration, including repositories without a remote. Current-checkout sessions, including sessions saved by earlier versions, work directly in the original checkout and can see its existing changes. One agent can run per worktree at a time. Use **Stop agent** to cancel a run. Unfinished runs are marked interrupted when the app restarts.

For Codex CLI, choose **Default** to let the agent edit project files and request extra access in the conversation, including for Git branch changes. **Read-only** is for inspection. **Full access** runs commands with your account’s permissions. Older CLI versions require app-server support for interactive approvals. The composer shows the modes and effort levels available for the selected connection and model. API agents can list, read, edit, and create repository files and inspect Git changes through a bounded tool loop, with at most 30 model responses per task. API agents cannot execute shell commands or delete files. Their tools reject repository traversal, symbolic links, and Git metadata. Existing files require a unique exact-text replacement. Read/edit previews are limited to 256 KB and file creation to 1 MB. API requests have a five-minute timeout. Model or provider errors are shown in the session; partial file changes remain available for review.

Each completed turn has a summary with its file count and line totals. **Show turn changes** opens the saved diff. **Undo turn** lists the affected files and turns before restoring their working files, staging and conversation. A branch switch, a moved HEAD or a later edit to an affected file blocks the restore.

## Review a repository

1. Click the repository name or press Cmd+O. Browse to a Git folder, or paste its absolute path, then open **Changes**.
2. In **Comparison**, choose **Working changes** for all changes since HEAD, **Unstaged changes** for edits since the index, or **Staged changes** for the index against HEAD. Working and unstaged comparisons include untracked files. **Compare branch** uses the merge base of the chosen branch and HEAD.
3. Choose **Git revisions** to browse the 20 latest commits reachable from HEAD. Select a commit to compare it with its first parent. The first commit compares with the empty tree. **Compare revisions** accepts branches, tags, and commit IDs for both ends. Each review stays with the resolved commit pair.
4. Choose a file. Press / to filter paths or use the arrows below the diff to move through the filtered list. The hunk selector jumps between changed regions, and long diffs load in pages of 400 display rows. Drag the dividers to size the file list and review panel. Switch between split and unified views in the toolbar. Click an old or new line number to add a comment. Cmd+Enter submits it.
5. Add an overall summary and mark files viewed. Comments, resolved state, viewed fingerprints, and the summary save automatically. If a file's diff changes, its viewed mark becomes stale when you reopen it. Comments show a warning when their original diff changes.
6. Click **Copy feedback** to copy the summary and open comments, including file paths, line numbers, side, source context, HEAD, and diff fingerprints. Paste this into your editor, coding assistant, or issue tracker. **Export review as Markdown** opens a native save dialog.
7. Open **Commit & push** in Changes. Select a file under **Unstaged** or **Staged** to inspect its diff. Use the action beside its name to stage or unstage the whole file. On ordinary modified text files you can also stage or unstage individual hunks. Additions, deletions, renames, mode changes, binary files and files over the preview limit use the whole-file action.
8. Check the **Staged** list and Git author, enter a commit message and click **Commit staged changes**. The commit includes everything already staged in this checkout. Isolated tasks have their own index. Commit uses the repository’s Git identity, signing settings and hooks.
9. To publish a commit, check the remote, push address and destination branch, then click **Push**. The app sends the displayed commit through Git using the remote's configured transport and credentials. This works with GitHub, GitLab, self-hosted Git and local bare remotes. Local staging and commits also work offline.

To correct code directly in a diff, click the pencil beside a line on the working side. Choose the last line of the range and edit the text. **Save** updates the working file. **Save & stage** also adds the selected lines to the index for the next commit. This works in split and unified working, unstaged and task diffs, and in the **Unstaged** preview of **Commit & push**. The editor preserves line endings and checks for changes since the preview. If Git cannot match the selection to the index, the app reports that the file was saved and staging still needs review. The editor accepts writable UTF-8 files up to 2 MB and selections of up to 200 lines or 64 KB in one hunk.

The working comparison refreshes when files change. Cmd+R refreshes it on demand. Branch comparisons exclude uncommitted work. Git-detected renames show the previous path. Mode changes display Git’s old and new modes. Unmerged files can show a combined diff. Binary files have an explicit placeholder. The app limits text previews for untracked files to 2 MB and Git output to 4 MB, with a 15-second command timeout. The composer previews up to 8,000 characters of a selected patch and shows a truncation marker for longer patches. Highlighting is lightweight and language-independent.

Git is required on PATH. Install Apple's command-line tools if Git is unavailable. If the branch, HEAD or staged content changes during review, refresh the Git window before committing. A rejected push leaves the local commit available for inspection and retry.

## Local data

Review state, recent repositories, provider settings, and agent session history live under `~/Library/Application Support/Hunklo/`. The app keeps isolated task worktrees in the `worktrees` directory under the same application data directory. They contain the task’s actual files, including uncommitted work. The app stores notes per worktree and comparison. Commit reviews use the resolved pair of Git object IDs. Saved files use owner-only permissions. Agent history can include prompts, source content, and tool output. The UI retains the latest 500 events, with 16 KB per agent output event and up to 64 KB per user task; API conversation context is retained separately and limited to 2 MB per request. Drafts (including any attached patches), theme, and panel layout are stored in the app's WebKit storage.

API keys pasted into Providers are kept in backend memory and are not saved in provider settings or browser storage. Re-enter them after restarting, or provide an environment variable to the process launching the app. Changing a provider's URL or key-variable name clears its in-memory key. A Finder launch may not inherit variables exported in a terminal. Agent tasks send prompts and tool context to the selected provider; ordinary Git review stays local. CLI providers additionally use their own authentication, settings, and session storage.

## Build and test

Requires macOS 15+, Go 1.26+, Node 22.12+, and Xcode command-line tools. The Wails CLI is not needed to rebuild.

```sh
make dev
make test
make build
make run
```

`make build` installs frontend dependencies, builds the embedded React UI, compiles a production app, packages it, and applies an ad hoc local signature. The resulting app works without Node, Go, or a web server running. It is not notarized for distribution to other machines.

For browser development, run `make preview` after building the frontend and visit http://127.0.0.1:7421. Native folder selection, clipboard, and save dialogs are available in the desktop app. Preview mode uses the same real Go/Git backend.

Backend tests cover working/staged/branch comparisons, diverged merge bases, unborn repositories, unusual file names, binary files, empty files, deletions, symbolic links, invalid inputs, persisted review state, and HTTP origin checks. Harness tests use local HTTP fixtures for all three API protocols and local fake CLI executables to verify edits, tool results, continuation after restart, key handling, concurrent-run exclusion, and process-group cancellation. They do not call paid providers.

For browser smoke tests, launch a preview with disposable state (for example, `go run ./apps/desktop/cmd/preview -state /tmp/hunklo-test-state`) and set `PLAYWRIGHT_MODULE` to an installed Playwright module. Set `REVIEW_URL` to override the default preview address and `REVIEW_BROWSER=webkit` to exercise the desktop rendering engine.

- `node tests/providers-smoke.cjs` configures both CLI profiles from the first-run screen and runs one task per profile with isolated CLI fixtures.
- `node tests/harness-smoke.cjs` checks API credentials and model discovery, runs a local agent through an edit and review feedback, then verifies continuation, cancellation, and persistence.
- `node tests/smoke.cjs` exercises the Git diff viewer and review tools.
- `node tests/audit-regressions-smoke.cjs` runs two editing turns in a temporary repository and checks their diffs, counters, navigation and undo.
- `node tests/git-workflow-smoke.cjs` edits working lines in an isolated task, verifies that selective staging excludes adjacent changes, checks the staged preview and pushes the reviewed commit to a local bare remote. It also checks the original checkout's index and exercises a new project from folder selection and Git initialization through its first commit and push.
