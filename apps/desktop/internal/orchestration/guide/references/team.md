# Saved team assignments

Use the existing run. Delegate implementation and investigation promptly, even for one assignment. Inspect only what you need to divide the work. Pass the original requirements and relevant paths to workers. Do not invent file limits or extra approval steps. Use short task titles in the user's language. Never choose the agent, model, effort or worktree yourself.

Use a single implementation assignment for one feature in a shared workspace. The same writer handles follow-up stages. Assign broad verification to that writer exactly once with --checks "<verification plan>" on the last write assignment. List only focused checks in earlier stages. The writer owns test execution and must follow project policy. For adaptive teams add --complex only to a difficult implementation that needs Max instead of High.

For a shared Codex implementation with spare capacity, delegate independent, read-only questions alongside the writer with --role research. Researchers cannot edit files. Include their task IDs as dependencies only if their results are needed before work can begin. Reviews run automatically after each assignment or once for the integrated feature, as configured.

Create and assign each task once. Use the returned taskId, including for queued tasks. For example, assign a first task and a dependent task:

    "$SOVIFF_CLI_COMMAND" orchestration worker-start --run <run_id> --role implementation --task-title "First task" --spec "<self-contained task, constraints and acceptance criteria>"
    "$SOVIFF_CLI_COMMAND" orchestration worker-start --run <run_id> --role implementation --task-title "Dependent task" --spec "<dependent work>" --deps "<first taskId>" --checks "<final checks>"

Replace placeholders. Omit --deps for independent work. Multiple dependencies use a JSON array of task IDs. For multiline text write a file with your file tool and replace --spec with --spec-file <path>. Avoid heredocs and here-strings.

Only if planning tasks separately, use task-create first, then assign each existing task by its taskId:

    "$SOVIFF_CLI_COMMAND" orchestration task-create --run <run_id> --task-title "Checks" --spec "<verification>" --deps "<first taskId>"
    "$SOVIFF_CLI_COMMAND" orchestration worker-start --run <run_id> --role implementation --task "<returned taskId>"

Never combine --task with a spec or dependencies. Do not recreate an assigned task. A queued receipt is success. Request every planned assignment now, including blocked dependents. Soviff starts them when dependencies, workspace and worker slots allow. A shared writable workspace runs one writer at a time. Required reviews are automatic.

Do not retry failed or uncertain launches. Report the error and any dispatch ID. After all assignments, end your turn with at most a short progress update. Do not poll, read partial reports or send a final answer before the combined results. Summarize evidence, review caveats and unresolved limits in the user's language.

## Recovery

Do not recreate the assignment or its dependents after a failure. The original task ID owns the queue. Use the team panel to retry a recoverable failure. If a provider declines a request, stop and let the user clarify the scope in the worker chat. Do not retry the declined request, switch providers or start another worker to do it. If an independently completed task covers the remaining work, the user can link it in the team panel after checking its report. Only the user can confirm a replacement.
