# Start independent workers in parallel (one-off crews only)

For a saved team, stop here. Use the existing run and the instructions in your team prompt or load references/team.md. The commands below apply only to one-off crews.

Each `worker-start` waits until its agent is ready (often about 10 seconds). Many agents run their
own tool calls one after another, so separate tool calls do not overlap. Start a group of up to
about 4 from one shell command instead, then start the rest as that group returns.

Rules:

- Put each spec in its own file and pass `--spec-file`, so no argument needs quoting.
- Give each start its own receipt file and error file, and collect each exit status.
- Read every receipt, including after a failure: a receipt with `next`, `failedStage` or recovery
  steps is handled exactly as for a single start. A missing or cut-off receipt is an unknown
  outcome: check `soviff orchestration worker-list` before anything else, and
  never start that spec again blindly.
- Use the form for the shell that runs the CLI. `soviff` stands for the executable path you resolved;
  quote it if it contains spaces.

POSIX shells (bash, zsh):

```sh
d=$(mktemp -d)
soviff orchestration worker-start --spec-file w1.md --worktree new-child --name w1 --agent codex >"$d/w1.out" 2>"$d/w1.err" & p1=$!
soviff orchestration worker-start --spec-file w2.md --worktree new-child --name w2 --agent codex >"$d/w2.out" 2>"$d/w2.err" & p2=$!
s=0; wait "$p1" || s=$?; echo "w1 exit $s"
s=0; wait "$p2" || s=$?; echo "w2 exit $s"
for f in "$d"/*; do echo "== $f"; cat "$f"; done
```
