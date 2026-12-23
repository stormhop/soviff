package main

import (
	"bytes"
	"database/sql"
	_ "embed"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"

	"github.com/stormhop/soviff/apps/desktop/internal/ports"
	"github.com/stormhop/soviff/apps/desktop/internal/resources"
	"github.com/stormhop/soviff/apps/desktop/internal/usage"
)

const fixtureTime = "2026-12-04T10:00:00Z"

//go:embed demo.sql
var demoSQL string

//go:embed agent_cycle.sql
var agentCycleSQL string

func prepareDemo(parent string) (string, error) {
	if parent != "" {
		if err := os.MkdirAll(parent, 0700); err != nil {
			return "", err
		}
	}
	dir, err := os.MkdirTemp(parent, "demo-")
	if err != nil {
		return "", err
	}
	dir, err = filepath.Abs(dir)
	if err != nil {
		return "", err
	}
	dir, err = filepath.EvalSymlinks(dir)
	if err != nil {
		return "", err
	}
	bin := filepath.Join(dir, "bin")
	if err = os.Mkdir(bin, 0700); err != nil {
		return "", err
	}
	helper := "fakeagent"
	if runtime.GOOS == "windows" {
		helper += ".exe"
	}
	build := exec.Command("go", "build", "-o", filepath.Join(bin, helper), "./cmd/fakeagent")
	if _, err := os.Stat("cmd/fakeagent"); os.IsNotExist(err) {
		build.Dir = "apps/desktop"
	}
	if out, err := build.CombinedOutput(); err != nil {
		return "", fmt.Errorf("build fakeagent: %w: %s", err, out)
	}
	for _, name := range []string{"codex", "claude", "gh", "glab"} {
		if runtime.GOOS == "windows" {
			err = os.Link(filepath.Join(bin, helper), filepath.Join(bin, name+".exe"))
		} else {
			err = os.Symlink("fakeagent", filepath.Join(bin, name))
		}
		if err != nil {
			return "", err
		}
	}
	if runtime.GOOS == "windows" {
		if err = os.Setenv("USERPROFILE", dir); err != nil {
			return "", err
		}
	}
	for key, value := range map[string]string{
		"HOME":                dir,
		"PATH":                bin + string(os.PathListSeparator) + os.Getenv("PATH"),
		"CODEX_HOME":          filepath.Join(dir, ".codex"),
		"CLAUDE_CONFIG_DIR":   filepath.Join(dir, ".claude"),
		"XDG_CONFIG_HOME":     dir,
		"GIT_CONFIG_NOSYSTEM": "1",
		"GIT_CONFIG_GLOBAL":   os.DevNull,
		"GIT_AUTHOR_NAME":     "Alex",
		"GIT_AUTHOR_EMAIL":    "alex@example.test",
		"GIT_COMMITTER_NAME":  "Alex",
		"GIT_COMMITTER_EMAIL": "alex@example.test",
		"GIT_AUTHOR_DATE":     fixtureTime,
		"GIT_COMMITTER_DATE":  fixtureTime,
	} {
		if err = os.Setenv(key, value); err != nil {
			return "", err
		}
	}
	for _, name := range []string{"Atlas", "Beacon", "Harbor"} {
		repo := filepath.Join(dir, name)
		if err = os.Mkdir(repo, 0700); err != nil {
			return "", err
		}
		git := func(args ...string) error {
			cmd := exec.Command("git", args...)
			cmd.Dir = repo
			out, err := cmd.CombinedOutput()
			if err != nil {
				return fmt.Errorf("git %v: %w: %s", args, err, out)
			}
			return nil
		}
		if err = git("init", "-q", "-b", "main"); err != nil {
			return "", err
		}
		if err = os.WriteFile(filepath.Join(repo, "index.ts"), []byte("export const pageSize = 20;\n"), 0600); err != nil {
			return "", err
		}
		if err = git("add", "index.ts"); err != nil {
			return "", err
		}
		if err = git("commit", "-qm", "Initialize "+name); err != nil {
			return "", err
		}
		if name == "Atlas" {
			if err = git("remote", "add", "origin", "https://github.com/example/atlas.git"); err != nil {
				return "", err
			}
			for _, branch := range []string{"pagination", "retry-checks", "archive"} {
				if err = git("worktree", "add", "-qb", branch, filepath.Join(dir, branch)); err != nil {
					return "", err
				}
			}
			if err = os.WriteFile(filepath.Join(dir, "pagination", "index.ts"), []byte("export const pageSize = 50;\n"), 0600); err != nil {
				return "", err
			}
		}
	}
	if err = os.WriteFile(filepath.Join(dir, ".profile"), []byte("PS1='atlas $ '\nexport PS1\nprintf 'Atlas development shell\\n'\n"), 0600); err != nil {
		return "", err
	}
	return dir, nil
}

func seedDemo(dir string, agentCycle bool) error {
	conn, err := sql.Open("sqlite", filepath.Join(dir, "soviff.db"))
	if err != nil {
		return err
	}
	defer conn.Close()
	tx, err := conn.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err = tx.Exec("PRAGMA busy_timeout=5000"); err != nil {
		return err
	}
	if _, err = tx.Exec("CREATE TEMP TABLE fixture(root TEXT,stamp TEXT,separator TEXT,shell TEXT)"); err != nil {
		return err
	}
	shell := "/bin/sh"
	if runtime.GOOS == "windows" {
		shell = ""
	}
	if _, err = tx.Exec("INSERT INTO fixture VALUES(?,?,?,?)", dir, fixtureTime, string(filepath.Separator), shell); err != nil {
		return err
	}
	if _, err = tx.Exec(demoSQL); err != nil {
		return err
	}
	if agentCycle {
		if _, err = tx.Exec(agentCycleSQL); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func registerDemo(mux *http.ServeMux) {
	mux.HandleFunc("/api/usage/read", func(w http.ResponseWriter, r *http.Request) {
		var req struct{ Provider string }
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			http.Error(w, err.Error(), 400)
			return
		}
		used := 37.0
		if req.Provider == "claude" {
			used = 62
		}
		windows := []usage.Window{{Used: used, Reset: 1796385600, Minutes: 300}}
		json.NewEncoder(w).Encode(map[string]any{"windows": windows, "accounts": []any{}})
	})
	mux.HandleFunc("/api/resources/read", func(w http.ResponseWriter, r *http.Request) {
		json.NewEncoder(w).Encode(resources.Snapshot{CPU: 3, RSS: 284000000, Pressure: "Normal", Processes: []resources.Process{}})
	})
	mux.HandleFunc("/api/ports/list", func(w http.ResponseWriter, r *http.Request) {
		json.NewEncoder(w).Encode([]ports.Port{{Number: 5173, PID: "1234", Command: "vite", Workspace: true}})
	})
}

func registerDemoIndex(mux *http.ServeMux, dist string) {
	mux.HandleFunc("GET /{$}", func(w http.ResponseWriter, r *http.Request) {
		index, err := os.ReadFile(filepath.Join(dist, "index.html"))
		if err != nil {
			http.Error(w, err.Error(), 500)
			return
		}
		const init = `<head><script>
if (!location.hash && !localStorage.getItem("soviff.startupRoute")) history.replaceState(null, "", "#screen=workspaces&ws=pagination&tab=chat:search");
if (!localStorage.getItem("soviff.right.panel.pagination")) localStorage.setItem("soviff.right.panel.pagination", JSON.stringify("Source Control"));
</script>`
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Write(bytes.Replace(index, []byte("<head>"), []byte(init), 1))
	})
}
