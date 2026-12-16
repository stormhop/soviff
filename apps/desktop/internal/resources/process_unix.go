//go:build !windows

package resources

import (
	"context"
	"os/exec"
	"strconv"
	"strings"
)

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
