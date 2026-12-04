package cliupdate

import (
	"context"
	"errors"
	"strings"
	"testing"
)

func TestParseVersion(t *testing.T) {
	for input, want := range map[string]string{
		"codex-cli 0.130.2\n":        "0.130.2",
		"2.1.330 (Claude Code)":      "2.1.330",
		"warning: x\nv1.5.24-beta.1": "1.5.24-beta.1",
		"no version here":            "",
		"build 1.2.3.4":              "1.2.3",
	} {
		if got := ParseVersion(input); got != want {
			t.Errorf("%q: got %q want %q", input, got, want)
		}
	}
}

func TestNewer(t *testing.T) {
	if !Newer("1.5.24", "1.5.23") || Newer("1.5.23", "1.5.23") || Newer("1.5.22", "1.5.23") || Newer("", "1.0.0") || Newer("bad", "1.0.0") {
		t.Fatal("unexpected comparison")
	}
}

func TestPlanFor(t *testing.T) {
	cases := []struct {
		kind, installed, path string
		want                  Plan
	}{
		{"claude", "2.1.0", "/Users/me/.local/share/claude/versions/2.1.0", Plan{Runnable: true, Args: []string{"update"}}},
		{"claude", "2.1.0", "/opt/homebrew/Caskroom/claude-code/2.1.0/claude", Plan{Command: "brew upgrade --cask claude-code"}},
		{"codex", "0.130.0", "/usr/local/bin/codex", Plan{Runnable: true, Args: []string{"update"}}},
		{"codex", "0.120.0", "/usr/local/bin/codex", Plan{Command: "npm install -g @openai/codex@latest"}},
		{"codex", "0.130.0", "/usr/local/lib/node_modules/@openai/codex/bin/codex.js", Plan{Command: "npm install -g @openai/codex@latest"}},
		{"codex", "0.130.0", "/opt/homebrew/Cellar/codex/0.130.0/bin/codex", Plan{Command: "brew upgrade codex"}},
		{"codex", "0.174.0", "/Users/test/Library/Application Support/orca/agent-runtimes/codex/0.174.0/bin/codex", Plan{}},
	}
	for _, c := range cases {
		got := PlanFor(c.kind, c.installed, c.path)
		if got.Runnable != c.want.Runnable || got.Command != c.want.Command || strings.Join(got.Args, " ") != strings.Join(c.want.Args, " ") {
			t.Errorf("%s %s: got %+v want %+v", c.kind, c.path, got, c.want)
		}
	}
}

func fakeChecker(versions map[string]string, latest map[string]string) (*Checker, *[]string) {
	calls := []string{}
	c := &Checker{
		Resolve: func(binary string) (string, error) {
			if _, ok := versions[binary]; !ok {
				return "", errors.New("missing")
			}
			return "/bin/" + binary, nil
		},
		Exec: func(_ context.Context, path string, args ...string) (string, error) {
			calls = append(calls, path+" "+strings.Join(args, " "))
			if args[0] == "--version" {
				return versions[strings.TrimPrefix(path, "/bin/")], nil
			}
			return "", nil
		},
		Latest: func(_ context.Context, pkg string) (string, error) { return latest[pkg], nil },
	}
	return c, &calls
}

func TestCheckListsOnlyOutdatedCLIs(t *testing.T) {
	c, _ := fakeChecker(
		map[string]string{"codex": "codex-cli 0.130.0", "claude": "2.1.330 (Claude Code)"},
		map[string]string{"@openai/codex": "0.131.0", "@anthropic-ai/claude-code": "2.1.330"},
	)
	got := c.Check(context.Background(), []Agent{
		{ID: "codex", Kind: "codex", Name: "Codex CLI", Binary: "codex"},
		{ID: "claude", Kind: "claude", Name: "Claude Code", Binary: "claude"},
		{ID: "acp", Kind: "acp", Name: "Other", Binary: "other"},
		{ID: "gone", Kind: "codex", Name: "Missing", Binary: "missing"},
	})
	if len(got) != 1 || got[0].Agent != "codex" || got[0].Installed != "0.130.0" || got[0].Latest != "0.131.0" || !got[0].Runnable {
		t.Fatalf("%+v", got)
	}
}

func TestRunUsesSelfUpdate(t *testing.T) {
	c, calls := fakeChecker(map[string]string{"claude": "2.1.0"}, nil)
	if err := c.Run(context.Background(), Agent{ID: "claude", Kind: "claude", Binary: "claude"}); err != nil {
		t.Fatal(err)
	}
	if (*calls)[len(*calls)-1] != "/bin/claude update" {
		t.Fatal(*calls)
	}
}
