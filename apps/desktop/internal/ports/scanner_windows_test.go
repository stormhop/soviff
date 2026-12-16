//go:build windows

package ports

import (
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/resources"
	"golang.org/x/sys/windows"
)

func TestWindowsPortByteOrder(t *testing.T) {
	if got := windowsPort(0x5000); got != 80 {
		t.Fatalf("port = %d, want 80", got)
	}
}

func TestAssignOwnedRequiresWorkspaceTerminalAncestor(t *testing.T) {
	processes := map[uint32]windows.ProcessEntry32{
		10: {ProcessID: 10, ParentProcessID: 1},
		11: {ProcessID: 11, ParentProcessID: 10},
		12: {ProcessID: 12, ParentProcessID: 1},
	}
	owners := map[int]resources.Owner{10: {Workspace: "workspace-1", Kind: "Terminal"}}
	rows := []Port{{PID: "11"}, {PID: "12"}}
	assignOwned(rows, processes, owners, "workspace-1")
	if !rows[0].Workspace || rows[1].Workspace {
		t.Fatalf("workspace attribution = %+v", rows)
	}
}
