package orchestration

import (
	"fmt"
	"slices"
	"strings"
)

var commands = map[string]string{
	"status": "", "skills.get.orchestration": "reference references full",
	"worktree.current": "", "worktree.list": "repo", "worktree.ps": "repo", "worktree.show": "worktree", "worktree.create": "name parent agent prompt setup", "worktree.set": "worktree comment workspace-status", "worktree.rm": "worktree force",
	"orchestration.run-create":  "objective",
	"orchestration.task-create": "spec task-title deps depends-on stage", "orchestration.task-list": "ready brief status", "orchestration.task-update": "id task status result stage",
	"orchestration.worker-start": "task spec task-title worktree name agent model effort keep-open retry-of setup stage role",
	"orchestration.worker-list":  "", "orchestration.worker-show": "dispatch", "orchestration.worker-read": "dispatch limit", "orchestration.worker-stop": "dispatch", "orchestration.worker-release": "dispatch", "orchestration.worker-keep-open": "dispatch", "orchestration.worker-abandon": "dispatch",
	"orchestration.send": "to type subject body interrupt task-id dispatch-id outcome files-modified verdict", "orchestration.ask": "question options wait", "orchestration.reply": "id body", "orchestration.check": "limit", "orchestration.inbox": "limit",
	"orchestration.gate-create": "task question options", "orchestration.gate-resolve": "id resolution", "orchestration.approve": "dispatch prompt reason", "orchestration.deny": "dispatch prompt reason", "orchestration.dispatch-show": "task preamble", "orchestration.reset": "tasks messages all",
}

func BooleanFlag(key string) bool {
	return slices.Contains(strings.Fields("json full references force ready brief keep-open interrupt wait preamble tasks messages all"), key)
}
func Validate(method string, f Flags) error {
	args, ok := commands[method]
	if !ok {
		return Fail("invalid_argument", "Unknown command: "+strings.ReplaceAll(method, ".", " "))
	}
	allowed := strings.Fields(args)
	for key, value := range f {
		if key == "cwd" || key == "json" || (key == "run" && strings.HasPrefix(method, "orchestration.")) {
			continue
		}
		if !slices.Contains(allowed, key) {
			return Fail("invalid_argument", fmt.Sprintf("Unknown flag --%s for %s", key, method))
		}
		if BooleanFlag(key) && value != "true" {
			return Fail("invalid_argument", "Invalid boolean flag --"+key)
		}
	}
	return nil
}
