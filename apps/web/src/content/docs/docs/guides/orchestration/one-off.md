---
title: "One-off crews"
description: "Start workers from a regular chat without saving a team."
---

Type `/soviff-orchestration` in a regular chat and describe the task. Name the agents you want:

> /soviff-orchestration Have Codex review the last commit while you update the README. Report both results.

Codex and Claude Code need the orchestration skill for this. Install it in **Settings → Orchestration → General**. Antigravity gets the instructions from the bundled command.

Under the hood, the agent runs the [`soviff` command](/docs/reference/cli/) to create tasks and read reports.

How deep workers may start workers of their own is set by **Maximum nested worker depth**. A depth of 1 lets only the coordinator start them.
