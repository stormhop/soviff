package orchestration

import (
	"fmt"
	"slices"
	"strings"
)

var commands = map[string]string{
	"status": "", "skills.get.orchestration": "reference references full",
	"skills.get.jira": "", "jira.list": "project filter query limit", "jira.show": "key", "jira.transitions": "key", "jira.comment": "key body", "jira.move": "key status", "jira.create": "project type title body",
	"skills.get.github": "", "github.issue-list": "repo filter state query limit", "github.issue-show": "repo number", "github.issue-create": "title body labels", "github.issue-comment": "number body", "github.pr-list": "repo filter state query limit", "github.pr-show": "repo number", "github.pr-diff": "repo number path", "github.pr-create": "title body base draft", "github.pr-comment": "number body", "github.pr-reply": "number thread body", "github.pr-resolve": "number thread", "github.job-log": "repo id",
	"skills.get.gitlab": "", "gitlab.issue-list": "repo filter state query limit", "gitlab.issue-show": "repo number", "gitlab.issue-create": "title body labels", "gitlab.issue-comment": "number body", "gitlab.mr-list": "repo filter state query limit", "gitlab.mr-show": "repo number", "gitlab.mr-diff": "repo number path", "gitlab.mr-create": "title body base draft", "gitlab.mr-comment": "number body", "gitlab.mr-reply": "number thread body", "gitlab.mr-resolve": "number thread", "gitlab.job-log": "repo id",
	"worktree.current": "", "worktree.list": "repo", "worktree.ps": "repo", "worktree.show": "worktree", "worktree.create": "name parent agent prompt setup", "worktree.set": "worktree comment workspace-status", "worktree.rm": "worktree force",
	"orchestration.run-create": "objective", "orchestration.run-show": "",
	"orchestration.task-create": "spec task-title deps depends-on stage", "orchestration.task-list": "ready brief status", "orchestration.task-update": "id task status result stage",
	"orchestration.worker-start": "task spec task-title deps depends-on checks complex worktree name agent model effort keep-open retry-of setup stage role",
	"orchestration.worker-list":  "", "orchestration.worker-show": "dispatch", "orchestration.worker-read": "dispatch limit", "orchestration.worker-stop": "dispatch", "orchestration.worker-release": "dispatch", "orchestration.worker-keep-open": "dispatch", "orchestration.worker-abandon": "dispatch",
	"orchestration.send": "to type subject body interrupt task-id dispatch-id outcome files-modified verdict", "orchestration.ask": "question options wait", "orchestration.reply": "id body", "orchestration.check": "limit", "orchestration.inbox": "limit",
	"orchestration.gate-create": "task question options", "orchestration.gate-resolve": "id resolution", "orchestration.approve": "dispatch prompt reason", "orchestration.deny": "dispatch prompt reason", "orchestration.dispatch-show": "task preamble", "orchestration.reset": "tasks messages all",
}

func BooleanFlag(key string) bool {
	return slices.Contains(strings.Fields("json full references complex force ready brief keep-open interrupt wait preamble tasks messages all draft"), key)
}
func Help(method string) (string, error) {
	if method == "" {
		return "Usage: soviff <command> [--json]\nCommands: status, skills get orchestration, skills get jira, skills get github, skills get gitlab, jira, github, gitlab, worktree, orchestration\nUse soviff <command> --help for commands and flags.", nil
	}
	name := strings.ReplaceAll(method, ".", " ")
	prefix := method + "."
	var subcommands []string
	for command := range commands {
		if strings.HasPrefix(command, prefix) {
			subcommands = append(subcommands, strings.ReplaceAll(strings.TrimPrefix(command, prefix), ".", " "))
		}
	}
	if len(subcommands) > 0 {
		slices.Sort(subcommands)
		return "Usage: soviff " + name + " <command> [--json]\nCommands: " + strings.Join(subcommands, ", ") + "\nUse soviff " + name + " <command> --help for flags.", nil
	}
	args, ok := commands[method]
	if !ok {
		return "", Fail("invalid_argument", "Unknown command: "+name)
	}
	flags := []string{"--json"}
	if strings.HasPrefix(method, "orchestration.") {
		flags = append(flags, "--run <run_id>")
	}
	for _, key := range strings.Fields(args) {
		flag := "--" + key
		if !BooleanFlag(key) {
			flag += " <value>"
		}
		flags = append(flags, flag)
		if key == "spec" || key == "body" {
			flags = append(flags, "--"+key+"-file <path>")
		}
	}
	usage := "Usage: soviff " + name + " [flags]\nFlags: " + strings.Join(flags, ", ")
	switch method {
	case "orchestration.worker-start", "orchestration.task-create":
		usage += "\nSaved teams: use the existing run. Create with --task-title and either --spec or --spec-file. Set --deps to a taskId or a JSON array of task IDs at creation only."
		usage += "\nAssign with worker-start --run <run_id> --role implementation and either a new spec or --task <task_id>. Omit --agent, --model, --effort and --worktree. A queued task is already assigned."
		usage += "\nIn a shared team, use --role research for sandboxed Codex readers. Give the final implementation --checks <plan> once. Use --complex only when adaptive effort is enabled."
		usage += "\nExamples: soviff skills get orchestration --reference references/team.md"
	case "orchestration.run-show":
		usage += "\nShow the current or specified run and its counts without consuming messages."
	}
	return usage, nil
}

func changesHosted(command string) bool {
	for _, action := range []string{"-create", "-comment", "-reply", "-resolve"} {
		if strings.HasSuffix(command, action) {
			return true
		}
	}
	return false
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
