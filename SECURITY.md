# Security policy

## Supported versions

Only the latest release receives security fixes. Until the first release, that means the `main` branch.

## Reporting a vulnerability

Do not open a public issue for a security problem. Send a private report through
[GitHub Security Advisories](https://github.com/stormhop/soviff/security/advisories/new).

Include the Soviff version or commit, your macOS version, the steps to reproduce the problem and what an attacker
could gain. Remove access tokens and private code from logs and screenshots.

## Scope

In scope:

- Code execution or file access that bypasses the permission mode selected for a chat.
- Access to the local API from another website or another user account.
- Disclosure of integration tokens, agent credentials, chats or source code.
- A bypass of the signature, checksum or version checks in the updater.
- Code execution from opening a repository, file, diff or chat message in Soviff.

Out of scope:

- Actions an agent takes in Full access mode, or that you approved.
- Problems in Codex, Claude Code or Antigravity themselves. Report those to their vendors.
- Attacks that already require administrator access to the computer.

Details are published after a fix is available. Tell us in the report if you want to be credited.
