# Coordinator loop (one-off crews only)

For a saved team, stop here. Use the existing run and the instructions in your team prompt or load references/team.md. The commands below apply only to one-off crews.

## Task DAGs

A Task needs a Run, so create one first. Workers editing the same files at once
need separate workspaces.

```text
soviff orchestration run-create --objective "<goal>"
soviff orchestration task-create --spec "<dependent work>" --deps <json_array>
soviff orchestration task-list --ready --brief
soviff orchestration worker-start --task <task_id> --worktree current --agent <agent>
```

On every wake, start the Tasks `task-list --ready` shows.

## Several Runs

A later `run-create` keeps your earlier Runs: their mail still wakes you, but
commands without `--run` use the newest Run, so pass `--run <id>` for an earlier
one.
