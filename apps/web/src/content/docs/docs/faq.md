---
title: "FAQ"
description: "Short answers to common questions."
---

## Do I need a Soviff account?

No. There is no Soviff account and no Soviff server.

## Is Soviff free?

Yes. It is open source under the Apache License 2.0. Agents use your own plans, and you pay their providers.

## Can I use an API key instead of a subscription?

Soviff does not call models itself. If an agent CLI supports a key, it can use it. Antigravity, for example, accepts a Gemini API key.

## Which agents can I use?

Codex, Claude Code and Antigravity. All of them can work in one project at the same time.

## Does Soviff send my code anywhere?

Soviff does not. The agent sends what it needs to its provider, the same as in a terminal. See [Privacy](/privacy/).

## Does it work offline?

Files, diffs, commits, Git Graph and terminals do. Agents, push and integrations need a connection.

## Can I use it without Git?

Yes. Any folder can be a project, with chats, files and terminals. Worktrees, diffs and undo need Git.

## Can agents break something?

They run on your computer with your rights. Start with **Ask for approval**, add [agent rules](/docs/guides/chat/agent-rules/) for commands you never want, and commit often. **Undo turn** restores files in a Git project, but it cannot undo a sent request or a deleted database.

## Is there a Windows or Linux version?

Windows 11 builds are [available for testing](/docs/getting-started/installation/windows/). There is no Linux version.

## Is it built on Electron?

No. Soviff is written in Go and uses the system web view.

## In which languages is the interface?

English and Russian. By default it follows your system.
