# Messaging and gates

Handle a whole `check` batch before the next `check`. Use `inbox --run <id>` to read earlier mail. Use `ask --question "<question>" --options "<choices>"`, then end your turn. Soviff wakes you with the answer. Answer with `reply --id <message_id> --body "<answer>"`.

Create a decision with `gate-create --task <task_id> --question "<question>" --options '["yes","no"]'`. Resolve it once with `gate-resolve --id <gate_id> --resolution yes`. On answer_conflict, preserve the existing decision.
