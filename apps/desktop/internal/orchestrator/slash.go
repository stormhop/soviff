package orchestrator

import (
	"errors"
	"fmt"
	"strings"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
)

type SlashAction string

const (
	SlashSend    SlashAction = "send"
	SlashCompact SlashAction = "compact"
	SlashHandoff SlashAction = "handoff"
	SlashGoal    SlashAction = "goal"
)

type SlashResult struct {
	Action         SlashAction
	Command        string
	Prompt         string
	ModeOverride   string
	TargetProvider string
	GoalAction     string
}

const (
	GoalSet    = "set"
	GoalResume = "resume"
	GoalPause  = "pause"
	GoalClear  = "clear"
)

func ParseGoal(raw string) (action, objective string, ok bool) {
	trimmed := strings.TrimSpace(raw)
	cmd, rest := trimmed, ""
	if idx := strings.IndexAny(trimmed, " \t\n"); idx >= 0 {
		cmd, rest = trimmed[:idx], strings.TrimSpace(trimmed[idx+1:])
	}
	if !strings.EqualFold(cmd, "/goal") {
		return "", "", false
	}
	switch lower := strings.ToLower(rest); lower {
	case GoalResume, GoalPause, GoalClear:
		return lower, "", true
	}
	return GoalSet, rest, true
}

func ParseSlashCommand(raw string, caps model.ProviderCapabilities) (SlashResult, error) {
	trimmed := strings.TrimSpace(raw)
	if !strings.HasPrefix(trimmed, "/") {
		return SlashResult{Action: SlashSend, Prompt: trimmed}, nil
	}

	cmd := trimmed
	rest := ""
	if idx := strings.IndexAny(trimmed, " \t\n"); idx >= 0 {
		cmd = trimmed[:idx]
		rest = strings.TrimSpace(trimmed[idx+1:])
	}
	cmd = strings.ToLower(cmd)

	switch cmd {
	case "/soviff-orchestration", "/orchestration":
		return SlashResult{Action: SlashSend, Command: cmd, Prompt: strings.TrimSpace("Use the soviff-orchestration skill. Read the guide with the executable in SOVIFF_CLI_COMMAND: skills get soviff-orchestration. " + rest)}, nil
	case "/plan":
		if !caps.Plan && !hasMode(caps.Modes, "plan") {
			return SlashResult{}, errors.New("This provider does not support /plan mode")
		}
		if rest == "" {
			return SlashResult{}, errors.New("Enter a prompt after /plan")
		}
		return SlashResult{
			Action:       SlashSend,
			Command:      "/plan",
			Prompt:       rest,
			ModeOverride: "plan",
		}, nil

	case "/goal":
		if !caps.Goal {
			return SlashResult{}, errors.New("This provider does not support /goal")
		}
		action, objective, _ := ParseGoal(trimmed)
		if action == GoalSet && objective == "" {
			return SlashResult{}, errors.New("Describe the goal after /goal")
		}
		return SlashResult{Action: SlashGoal, Command: "/goal", Prompt: trimmed, GoalAction: action}, nil

	case "/compact":
		if !caps.Compact {
			return SlashResult{}, errors.New("This provider does not support /compact")
		}
		return SlashResult{
			Action:  SlashCompact,
			Command: "/compact",
		}, nil

	case "/review":
		prompt := "Review the current git changes carefully for bugs, edge cases, regressions, and maintainability issues. Cite specific files and lines. Do not modify files unless requested."
		if rest != "" {
			prompt = fmt.Sprintf("%s\n\nFocus: %s", prompt, rest)
		}
		return SlashResult{
			Action:  SlashSend,
			Command: "/review",
			Prompt:  prompt,
		}, nil

	case "/test":
		prompt := "Run the project's test suite, inspect any failures, and report the results clearly."
		if rest != "" {
			prompt = fmt.Sprintf("%s\n\nAdditional instructions: %s", prompt, rest)
		}
		return SlashResult{
			Action:  SlashSend,
			Command: "/test",
			Prompt:  prompt,
		}, nil

	case "/commit-msg":
		prompt := "Inspect the staged git changes (or working tree diff if nothing is staged) and write a concise, accurate commit message. Do not modify files or create a commit."
		if rest != "" {
			prompt = fmt.Sprintf("%s\n\nHint: %s", prompt, rest)
		}
		return SlashResult{
			Action:  SlashSend,
			Command: "/commit-msg",
			Prompt:  prompt,
		}, nil

	case "/handoff":
		if rest == "" {
			return SlashResult{}, errors.New("Specify target provider: /handoff <provider> [prompt]")
		}
		target := rest
		handoffPrompt := "Continue this task from the handoff summary."
		if idx := strings.IndexAny(rest, " \t\n"); idx >= 0 {
			target = strings.TrimSpace(rest[:idx])
			if tail := strings.TrimSpace(rest[idx+1:]); tail != "" {
				handoffPrompt = tail
			}
		}
		return SlashResult{
			Action:         SlashHandoff,
			Command:        "/handoff",
			TargetProvider: target,
			Prompt:         handoffPrompt,
		}, nil

	default:
		return SlashResult{Action: SlashSend, Prompt: trimmed}, nil
	}
}

func hasMode(modes []string, target string) bool {
	if len(modes) == 0 {
		return false
	}
	for _, m := range modes {
		if m == target {
			return true
		}
	}
	return false
}
