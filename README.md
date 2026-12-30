<div align="center">

<img src=".github/assets/banner.png" alt="Soviff. One window for your coding agents." width="100%">

[![macOS](https://img.shields.io/badge/macOS-15%2B-1f3a33)](#requirements)
[![Windows](https://img.shields.io/badge/Windows-11%20preview-1f3a33)](#requirements)
[![License](https://img.shields.io/badge/license-Apache--2.0-1f3a33)](LICENSE)
[![Status](https://img.shields.io/badge/status-beta-ffb400)](CHANGELOG.md)

**[Download](https://github.com/stormhop/soviff/releases/latest)** · [Build from source](#build-from-source) · [Features](#features) · [Docs](https://stormhop.github.io/soviff/docs/) · [Changelog](CHANGELOG.md) · [Discussions](https://github.com/stormhop/soviff/discussions)

</div>

Soviff is a desktop workspace for macOS and Windows that runs the coding agents installed on your computer.
Give Codex, Claude Code and Antigravity their own Git worktrees, follow their work, then review the diff, fix it in
place and open the pull request.
There is no Soviff account or cloud. Agents use your own CLI sign-ins.

> [!NOTE]
> Soviff is in beta. Features may change before 1.0. Please [report what breaks](https://github.com/stormhop/soviff/issues/new?template=bug_report.yml).

<img src=".github/assets/chat.png" alt="A chat with an agent next to the project files and Git changes" width="100%">

## What you can do

- **Run agents in parallel.** Each workspace is a checkout or a Git worktree with its own chats, terminals and tabs.
- **Answer the agent that needs you.** The Activity inbox lists open questions, approvals, failures and finished turns.
- **Review before you commit.** Edit the diff directly, leave line notes for the agent, then stage, commit and push.
- **Undo a turn.** Restore the files an agent changed and get your message back to edit and resend.
- **Work as a team.** A coordinator splits a task between agents and collects their reports and reviews.
- **Watch your limits.** The status bar shows provider quotas, reset times and a forecast.
- **Keep your data local.** Chats and settings live in SQLite. Integration tokens live in the macOS
  Keychain or are encrypted for your Windows account.

| Review and edit | Activity |
|---|---|
| <img src=".github/assets/review.png" alt="An editable diff with a changed line"> | <img src=".github/assets/agents.png" alt="The Activity inbox with questions, approvals and finished turns"> |

## Requirements

- **macOS** 15 Sequoia or later, on Apple silicon or Intel.
- **Windows** 11 on x64 or ARM64. This is an early preview: testing on real devices is not finished.
- [Codex](https://github.com/openai/codex), [Claude Code](https://docs.anthropic.com/en/docs/claude-code) or
  Antigravity (`agy`). Soviff can also install its own copy from **Settings → Providers**.
- Optional: `gh` and `glab` for GitHub and GitLab, `rg` for file search.

## Install

Get the latest beta from the [releases page](https://github.com/stormhop/soviff/releases/latest).

- **macOS**: open the `.dmg` and drag Soviff to **Applications**.
- **Windows**: run the `amd64` installer on x64 or the `arm64` one on ARM64. It is not signed yet, so SmartScreen shows a
  warning. A portable `.zip` is also available. Windows needs the WebView2 Runtime and Git for Windows.

`SHA256SUMS.txt` lists the checksums of all files.

## Build from source

Both systems need Go 1.26.11 or later and Node.js 22.12 or later.

**macOS**, with Xcode Command Line Tools:

```bash
git clone https://github.com/stormhop/soviff
cd soviff
make build
make run
```

The app is written to `apps/desktop/build/bin/Soviff.app`.

**Windows**, in PowerShell, with the WebView2 Runtime and Git for Windows:

```powershell
git clone https://github.com/stormhop/soviff
cd soviff
./scripts/windows.ps1 -Action build
```

The programs are written to `apps/desktop/build/windows-amd64` or `apps/desktop/build/windows-arm64`. For hot reload,
tests and installers, see the [development guide](docs/development.md).

## Features

Shortcuts are shown for macOS. On Windows, use Ctrl instead of ⌘.

<details>
<summary><b>Agents and chat</b></summary>

- One model picker for Codex, Claude Code and Antigravity with search, reasoning effort and speed modes.
- Permission modes: Ask for approval, Accept edits, Approve for me and Full access. Approvals, plans and
  agent questions appear above the composer, and requests from background chats wait in the sidebar.
- A message queue you can edit and reorder, history search, rewind, fork into a split pane and hand off to another agent.
- Undo turn for Codex and Claude Code. Agent rules block chosen commands and file changes in every permission mode.
- A Skills section in Settings to find, edit, create and install skills for all three agents.
- Notes on images and videos: pin a spot or box an area and send it to the agent.
- Subagents and background commands of Claude and Codex open from the timeline with live output and can be stopped.
- `@` files, skills, attachments up to 50 MB, offline voice input and a context ring with the share of the window in use.

</details>

<details>
<summary><b>Workspaces</b></summary>

- New worktree (⇧⌘N) in Auto, Branch or Name mode, with a base branch, parent, agent and first message.
- Setup and archive scripts from `soviff.yaml`, `.worktreeinclude` and shared directories.
- Spaces for work, clients or personal projects, each with its own projects, Jira, GitLab and GitHub accounts, agent and
  permissions.
- Worktrees created outside Soviff can be shown and opened. Any worktree can be hidden without deleting its folder.
- Merge and finish: merge a worktree branch, then archive or delete the workspace.
- Sleep, archive, restore and delete with a check for local changes, plus daily automatic cleanup.

</details>

<details>
<summary><b>Git</b></summary>

- Source Control with staged and unstaged changes, hunks, stage, discard, commit (⌘⏎), push, pull, fetch and rebase
  with conflict recovery. Discarded changes can be undone.
- Diffs in Monaco with in-place editing and line notes, a list or tree of changes and a "View all" diff of a group.
- Git Graph with filters, hash search and commit actions: diff, branch, checkout, cherry-pick and revert.
- Jira boards, GitLab merge requests and GitHub pull requests open from the sidebar. Work in a chat beside the issue or
  review, reply in threads, approve a revision, read failed job logs and retry them. New comments, mentions and review
  requests arrive in Activity inbox.
  Agents can read issues and reviews with
  `soviff github`, `soviff gitlab` and `soviff jira` without seeing your tokens.

</details>

<details>
<summary><b>Editor and terminal</b></summary>

- Monaco editor with autosave and disk-conflict handling. Markdown, CSV, PDF, Mermaid and images have their own views.
- Terminals run in a separate daemon and survive closing the window.
- Eleven themes, with a light and a dark one that switch with the system.
- Palettes for commands (⌘K), anything (⌘J) and files (⌘P), tabs with up to six split panes.

</details>

<details>
<summary><b>Agent teams</b></summary>

Turn on **Agent orchestration** under **Settings → Orchestration → General**. Choose **Teams → Create team**
to save a coordinator, an implementation agent and an optional reviewer. Each role has its own provider,
model and reasoning effort. Select a team on Home or in an empty project chat, then write a task in plain language.
The chat keeps its original team when you change the template.

The workers panel shows assigned tasks, current actions, pending approvals, reports and review verdicts.
In a shared workspace, one writer keeps its context across assignments. Choose **After each task** or **At the end** for review timing.
Open **Run statistics** to inspect queue time, concurrency and token counts. The coordinator receives the results together for a single summary.
Use **Read-only research** to let Codex workers inspect one folder in parallel. Use **Separate worktrees** to edit independent branches in parallel. Review each branch before combining your work.

For a one-off crew, start a regular chat with `/soviff-orchestration`.
See [Teams and orchestration](apps/web/src/content/docs/docs/guides/orchestration.mdx) for setup and recovery.

</details>

## Documentation

Read the docs at [stormhop.github.io/soviff/docs](https://stormhop.github.io/soviff/docs/).

- [Installation](apps/web/src/content/docs/docs/getting-started/installation/macos.md) and [your first workspace](apps/web/src/content/docs/docs/getting-started/first-workspace.md)
- [Tutorials](apps/web/src/content/docs/docs/getting-started/tutorials/): from a task to a commit, parallel agents, Jira to review, a team with a reviewer
- [Approvals](apps/web/src/content/docs/docs/guides/chat/approvals.md) and [agent rules](apps/web/src/content/docs/docs/guides/chat/agent-rules.md)
- [`soviff.yaml`](apps/web/src/content/docs/docs/reference/soviff-yaml.md), [shortcuts](apps/web/src/content/docs/docs/reference/keyboard-shortcuts.md) and [settings](apps/web/src/content/docs/docs/reference/settings/)
- [Troubleshooting](apps/web/src/content/docs/docs/troubleshooting/) and [FAQ](apps/web/src/content/docs/docs/faq.md)

## Contributing

Bug reports and ideas are welcome in [issues](https://github.com/stormhop/soviff/issues) and
[discussions](https://github.com/stormhop/soviff/discussions). Read [CONTRIBUTING.md](CONTRIBUTING.md) before you send
a pull request and [SECURITY.md](SECURITY.md) to report a vulnerability.

## License

[Apache License 2.0](LICENSE). Every build includes the licenses of its npm packages, Go modules and fonts in
`Soviff.app/Contents/Resources/THIRD_PARTY_NOTICES.txt`.
