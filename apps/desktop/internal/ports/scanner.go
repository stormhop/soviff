package ports

import (
	"context"
	"errors"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"
)

type Port struct {
	PID       string `json:"pid"`
	Command   string `json:"command"`
	Number    int    `json:"port"`
	Workspace bool   `json:"workspace"`
	Cwd       string `json:"cwd,omitempty"`
}

func parse(raw string) []Port {
	rows := []Port{}
	var pid, command string
	seen := map[string]bool{}
	for _, line := range strings.Split(raw, "\n") {
		if len(line) < 2 {
			continue
		}
		value := line[1:]
		switch line[0] {
		case 'p':
			pid = value
		case 'c':
			command = value
		case 'n':
			i := strings.LastIndex(value, ":")
			if i < 0 {
				continue
			}
			n, err := strconv.Atoi(value[i+1:])
			key := pid + ":" + strconv.Itoa(n)
			if err == nil && n > 0 && n <= 65535 && !seen[key] {
				seen[key] = true
				rows = append(rows, Port{PID: pid, Command: command, Number: n})
			}
		}
	}
	sort.SliceStable(rows, func(i, j int) bool { return rows[i].Number < rows[j].Number })
	return rows
}

func Scan(parent context.Context, root string) ([]Port, error) {
	ctx, cancel := context.WithTimeout(parent, 4*time.Second)
	defer cancel()
	raw, err := exec.CommandContext(ctx, "lsof", "-nP", "-iTCP", "-sTCP:LISTEN", "-Fpcn").Output()
	var exit *exec.ExitError
	if err != nil && !(errors.As(err, &exit) && exit.ExitCode() == 1 && len(exit.Stderr) == 0) {
		return nil, err
	}
	rows := parse(string(raw))
	if len(rows) == 0 {
		return rows, nil
	}
	parents, err := exec.CommandContext(ctx, "ps", "-axo", "pid=,ppid=").Output()
	if err != nil {
		return nil, err
	}
	tree := map[string]string{}
	for _, line := range strings.Split(string(parents), "\n") {
		f := strings.Fields(line)
		if len(f) == 2 {
			tree[f[0]] = f[1]
		}
	}
	needed := map[string]bool{}
	for _, row := range rows {
		for p := row.PID; p != "" && p != "0" && !needed[p]; p = tree[p] {
			needed[p] = true
		}
	}
	ids := []string{}
	for p := range needed {
		ids = append(ids, p)
	}
	dirs, err := exec.CommandContext(ctx, "lsof", "-a", "-p", strings.Join(ids, ","), "-d", "cwd", "-Fn").Output()
	if err != nil && len(dirs) == 0 {
		return nil, err
	}
	cwds := map[string]string{}
	pid := ""
	for _, line := range strings.Split(string(dirs), "\n") {
		if len(line) < 2 {
			continue
		}
		switch line[0] {
		case 'p':
			pid = line[1:]
		case 'n':
			cwds[pid] = line[1:]
		}
	}
	root, _ = filepath.Abs(root)
	if real, e := filepath.EvalSymlinks(root); e == nil {
		root = real
	}
	assign(rows, tree, cwds, root)
	return rows, nil
}

func assign(rows []Port, tree, cwds map[string]string, root string) {
	for i, row := range rows {
		for p := row.PID; p != "" && p != "0"; p = tree[p] {
			dir := cwds[p]
			if dir == "" || dir == "/" {
				continue
			}
			if rows[i].Cwd == "" {
				rows[i].Cwd = dir
			}
			if dir == root || strings.HasPrefix(dir, root+"/") {
				rows[i].Workspace = true
				break
			}
		}
	}
}

func Stoppable(rows []Port, pid string, port int) (int, error) {
	for _, row := range rows {
		if row.PID == pid && row.Number == port {
			if !row.Workspace {
				return 0, errors.New("Only workspace processes can be stopped")
			}
			n, err := strconv.Atoi(pid)
			if err != nil || n <= 1 {
				return 0, errors.New("Invalid process")
			}
			return n, nil
		}
	}
	return 0, errors.New("Port is no longer listening")
}
