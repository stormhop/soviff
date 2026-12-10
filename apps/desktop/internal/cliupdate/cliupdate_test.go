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
		{"antigravity", "1.5.27", "/Users/me/.local/bin/agy", Plan{Runnable: true, Args: []string{"update"}}},
		{"antigravity", "1.5.27", "/opt/homebrew/Caskroom/antigravity/1.5.27/agy", Plan{Command: "brew upgrade --cask antigravity"}},
		{"antigravity", "1.5.27", "/opt/homebrew/Cellar/agy/1.5.27/bin/agy", Plan{Command: "brew upgrade agy"}},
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
		Latest: func(_ context.Context, kind string) (string, error) { return latest[kind], nil },
	}
	return c, &calls
}

func TestCheckListsOnlyOutdatedCLIs(t *testing.T) {
	c, _ := fakeChecker(
		map[string]string{"codex": "codex-cli 0.130.0", "claude": "2.1.330 (Claude Code)", "agy": "1.5.27\n"},
		map[string]string{"codex": "0.131.0", "claude": "2.1.330", "antigravity": "1.5.28"},
	)
	got := c.Check(context.Background(), []Agent{
		{ID: "codex", Kind: "codex", Name: "Codex CLI", Binary: "codex"},
		{ID: "claude", Kind: "claude", Name: "Claude Code", Binary: "claude"},
		{ID: "antigravity", Kind: "antigravity", Name: "Antigravity", Binary: "agy"},
		{ID: "acp", Kind: "acp", Name: "Other", Binary: "other"},
		{ID: "gone", Kind: "codex", Name: "Missing", Binary: "missing"},
	})
	if len(got) != 2 ||
		got[0].Agent != "codex" || got[0].Installed != "0.130.0" || got[0].Latest != "0.131.0" || !got[0].Runnable ||
		got[1].Agent != "antigravity" || got[1].Kind != "antigravity" || got[1].Installed != "1.5.27" || got[1].Latest != "1.5.28" || !got[1].Runnable {
		t.Fatalf("%+v", got)
	}
}

func TestLatestDoesNotCacheLookupErrors(t *testing.T) {
	attempts := 0
	c, _ := fakeChecker(map[string]string{"agy": "1.5.27"}, nil)
	c.Latest = func(_ context.Context, kind string) (string, error) {
		attempts++
		if attempts == 1 {
			return "", errors.New("temporary offline")
		}
		return "1.5.28", nil
	}
	agents := []Agent{{ID: "antigravity", Kind: "antigravity", Name: "Antigravity", Binary: "agy"}}
	if got := c.Check(context.Background(), agents); len(got) != 0 {
		t.Fatalf("expected no updates on lookup failure, got %+v", got)
	}
	got := c.Check(context.Background(), agents)
	if len(got) != 1 || got[0].Latest != "1.5.28" || attempts != 2 {
		t.Fatalf("expected retry after error to succeed, got=%+v attempts=%d", got, attempts)
	}
	// Third call should hit the cache.
	if got := c.Check(context.Background(), agents); len(got) != 1 || attempts != 2 {
		t.Fatalf("expected cached lookup on third check, got=%+v attempts=%d", got, attempts)
	}
}

func TestRunUsesSelfUpdate(t *testing.T) {
	c, calls := fakeChecker(map[string]string{"claude": "2.1.0", "agy": "1.5.27"}, nil)
	if err := c.Run(context.Background(), Agent{ID: "claude", Kind: "claude", Binary: "claude"}); err != nil {
		t.Fatal(err)
	}
	if (*calls)[len(*calls)-1] != "/bin/claude update" {
		t.Fatal(*calls)
	}
	if err := c.Run(context.Background(), Agent{ID: "antigravity", Kind: "antigravity", Binary: "agy"}); err != nil {
		t.Fatal(err)
	}
	if (*calls)[len(*calls)-1] != "/bin/agy update" {
		t.Fatal(*calls)
	}
}
