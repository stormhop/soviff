package resources

import (
	"context"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
)

type Owner struct {
	Workspace string `json:"workspace,omitempty"`
	Session   string `json:"session,omitempty"`
	Kind      string `json:"kind,omitempty"`
	Title     string `json:"title,omitempty"`
	Provider  string `json:"provider,omitempty"`
}
type Process struct {
	PID    int     `json:"pid"`
	Parent int     `json:"parent"`
	CPU    float64 `json:"cpu"`
	RSS    int64   `json:"rss"`
	Name   string  `json:"name"`
	Depth  int     `json:"depth"`
	Owner
}
type Snapshot struct {
	Processes   []Process `json:"processes"`
	CPU         float64   `json:"cpu"`
	RSS         int64     `json:"rss"`
	Pressure    string    `json:"pressure,omitempty"`
	TotalMemory int64     `json:"totalMemory,omitempty"`
}

func Read(ctx context.Context, root int, owners map[int]Owner) (Snapshot, error) {
	for _, pid := range webProcesses() {
		owners[pid] = Owner{Kind: "WebKit"}
	}
	data, err := exec.CommandContext(ctx, "/bin/ps", "-axo", "pid=,ppid=,%cpu=,rss=,comm=").Output()
	if err != nil {
		return Snapshot{}, err
	}
	s := Tree(string(data), root, owners)
	host, _ := exec.CommandContext(ctx, "/usr/sbin/sysctl", "-n", "hw.memsize", "kern.memorystatus_vm_pressure_level").Output()
	values := strings.Fields(string(host))
	if len(values) > 0 {
		s.TotalMemory, _ = strconv.ParseInt(values[0], 10, 64)
	}
	if len(values) > 1 {
		s.Pressure = map[string]string{"1": "Normal", "2": "Warning", "4": "Critical"}[values[1]]
	}
	return s, nil
}
func Tree(data string, root int, owners map[int]Owner) Snapshot {
	var result Snapshot
	children := map[int][]int{}
	nodes := map[int]Process{}
	for _, line := range strings.Split(data, "\n") {
		f := strings.Fields(line)
		if len(f) < 5 {
			continue
		}
		pid, e := strconv.Atoi(f[0])
		ppid, e2 := strconv.Atoi(f[1])
		cpu, e3 := strconv.ParseFloat(f[2], 64)
		rss, e4 := strconv.ParseInt(f[3], 10, 64)
		if e != nil || e2 != nil || e3 != nil || e4 != nil {
			continue
		}
		nodes[pid] = Process{PID: pid, Parent: ppid, Name: filepath.Base(strings.Join(f[4:], " ")), CPU: cpu, RSS: rss * 1024}
		children[ppid] = append(children[ppid], pid)
	}
	seen := map[int]bool{}
	var visit func(int, int, Owner)
	visit = func(pid, depth int, owner Owner) {
		p, ok := nodes[pid]
		if !ok || seen[pid] {
			return
		}
		seen[pid] = true
		if o, ok := owners[pid]; ok {
			owner = o
		}
		p.Owner = owner
		p.Depth = depth
		result.Processes = append(result.Processes, p)
		result.CPU += p.CPU
		result.RSS += p.RSS
		for _, id := range children[pid] {
			visit(id, depth+1, owner)
		}
	}
	visit(root, 0, Owner{})
	roots := make([]int, 0, len(owners))
	for pid := range owners {
		roots = append(roots, pid)
	}
	sort.Slice(roots, func(i, j int) bool {
		if owners[roots[i]].Kind == "Daemon" && owners[roots[j]].Kind != "Daemon" {
			return true
		}
		if owners[roots[j]].Kind == "Daemon" && owners[roots[i]].Kind != "Daemon" {
			return false
		}
		return roots[i] < roots[j]
	})
	for _, pid := range roots {
		visit(pid, 0, Owner{})
	}
	return result
}
