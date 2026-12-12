# Worker teardown

A worker has three distinct endings: **settled** (attempt/Task outcome),
**ended** (dormant session), and **destroyed** (process proven gone). Keep Task
outcome, Dispatch attempt, and process/resource liveness separate. Silence, a
timeout, or `unverifiable` liveness supplies no proof of exit; a settled Task
can still have live or unverifiable resources.

## Settled: attempt and Task outcome

- `worker_done` settles the Dispatch and its Task: `succeeded` completes both,
  `failed` fails both. A reported failure is a conclusion; never mark it
  completed.
- If a worker exits without reporting, Soviff mails the coordinator with its stop reason. Inspect worker-show before retrying.

## Ended: the session is dormant, not destroyed

- An accepted report can arm automatic release when supported; auto-close runs
  only while the agent rests, while a working or needs-input agent keeps its
  chat. `--keep-open` (or `worker-keep-open`) prevents automatic close.
  Auto-close and keep-open never change the Task's outcome.
- Records persist after close. Send to dispatch:<id> to start a follow-up Task in the worker workspace.
