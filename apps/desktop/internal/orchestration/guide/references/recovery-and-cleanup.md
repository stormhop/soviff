# Recovery and cleanup

Act only on proof. `worker-list --run <run_id>` gives
each worker's liveness and `next`; follow it.

After three failed starts in one `--retry-of` chain, the Dispatch circuit-breaks and the Task fails. A worker’s own failed report does not advance that count. Report the failure and stop automatic retries. Reopen the same Task only when the user explicitly asks to retry or reassign it.

Retry a failed or stopped attempt on the same Task; `--spec` would create a new
one. Placement is not inherited:

```text
soviff orchestration worker-start --task <task_id> --retry-of <dispatch_id> --worktree <placement> --agent <agent>
```

`--retry-of` names the newest failed attempt. Retry only after the cause
changes; the same start against an unchanged failure (an unavailable agent)
fails the same way, so report it instead.

`worker-stop` exits 1 with `stop_unknown` when it cannot prove the agent
stopped; check `worker-show` before acting again.

`orchestration reset` deletes coordination state; run it only when the user
gives that state up.

Silence, a startup timeout, or `unverifiable` liveness alone never proves exit or
authorizes autonomous stop, abandon, retry, or release.

For explicit user cancellation of an unsettled attempt, including an unknown
start, request `soviff orchestration worker-stop --dispatch <dispatch_id>`.
Prior exit is not required: guarded stop can attempt cancellation of an exact
owned live agent or one with exact identity but unverifiable liveness. Respect
identity, custody, and Keep open refusals; never close or reuse an unknown or
user-owned process. Claim cancellation only on a confirmed stopped result. On
`stop_unknown`, inspect `worker-show` and the receipt, then report the unresolved
blocker; do not blindly repeat stop, retry, or start fresh.

For explicit intentional abandonment, use
`soviff orchestration worker-abandon --dispatch <dispatch_id>` to fence and
settle the assignment while retaining possibly-live resources. This does not
cancel physical work or prove exit; never silently substitute it for cancellation.
A same-runtime in-flight stop must finish first. Reopen only after the Dispatch
is settled; never reuse an unproven or still-busy predecessor.

Reopen and start the same Task in its owning Run:

```text
soviff orchestration task-update --id <task_id> --status ready --run <owning_run_id>
soviff orchestration worker-start --task <task_id> --run <owning_run_id> --worktree <placement> --agent <agent>
```

