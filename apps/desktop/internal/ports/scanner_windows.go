//go:build windows

package ports

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"
	"unsafe"

	"github.com/stormhop/soviff/apps/desktop/internal/resources"
	"golang.org/x/sys/windows"
)

const (
	afInet              = 2
	afInet6             = 23
	tcpTableOwnerPidAll = 5
	tcpStateListen      = 2
	th32csSnapProcess   = 0x00000002
)

type tcpRowOwnerPID struct {
	State      uint32
	LocalAddr  uint32
	LocalPort  uint32
	RemoteAddr uint32
	RemotePort uint32
	OwningPID  uint32
}

type tcp6RowOwnerPID struct {
	LocalAddr     [16]byte
	LocalScopeID  uint32
	LocalPort     uint32
	RemoteAddr    [16]byte
	RemoteScopeID uint32
	RemotePort    uint32
	State         uint32
	OwningPID     uint32
}

func ScanOwned(ctx context.Context, _ string, owners map[int]resources.Owner, workspaceID string) ([]Port, error) {
	ctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	processes, err := windowsProcessParents()
	if err != nil {
		return nil, err
	}
	rows := []Port{}
	for _, family := range []uint32{afInet, afInet6} {
		data, err := tcpTable(ctx, family)
		if err != nil {
			return nil, err
		}
		if family == afInet {
			if len(data) < 4 {
				return nil, errors.New("Invalid Windows TCP table")
			}
			count := *(*uint32)(unsafe.Pointer(&data[0]))
			rowSize := int(unsafe.Sizeof(tcpRowOwnerPID{}))
			if uint64(count)*uint64(rowSize)+4 > uint64(len(data)) {
				return nil, errors.New("Invalid Windows TCP table size")
			}
			for i := uint32(0); i < count; i++ {
				r := *(*tcpRowOwnerPID)(unsafe.Pointer(&data[4+int(i)*rowSize]))
				if r.State != tcpStateListen {
					continue
				}
				port := int(windowsPort(r.LocalPort))
				rows = append(rows, Port{PID: strconv.FormatUint(uint64(r.OwningPID), 10), Number: port, Command: windowsProcessName(r.OwningPID, processes)})
			}
		} else {
			if len(data) < 4 {
				return nil, errors.New("Invalid Windows TCP table")
			}
			count := *(*uint32)(unsafe.Pointer(&data[0]))
			rowSize := int(unsafe.Sizeof(tcp6RowOwnerPID{}))
			if uint64(count)*uint64(rowSize)+4 > uint64(len(data)) {
				return nil, errors.New("Invalid Windows TCP table size")
			}
			for i := uint32(0); i < count; i++ {
				r := *(*tcp6RowOwnerPID)(unsafe.Pointer(&data[4+int(i)*rowSize]))
				if r.State != tcpStateListen {
					continue
				}
				port := int(windowsPort(r.LocalPort))
				rows = append(rows, Port{PID: strconv.FormatUint(uint64(r.OwningPID), 10), Number: port, Command: windowsProcessName(r.OwningPID, processes)})
			}
		}
	}
	assignOwned(rows, processes, owners, workspaceID)
	sort.SliceStable(rows, func(i, j int) bool {
		if rows[i].Number == rows[j].Number {
			return rows[i].PID < rows[j].PID
		}
		return rows[i].Number < rows[j].Number
	})
	return rows, nil
}

func tcpTable(ctx context.Context, family uint32) ([]byte, error) {
	iphlpapi := windows.NewLazySystemDLL("iphlpapi.dll")
	get := iphlpapi.NewProc("GetExtendedTcpTable")
	var size uint32
	result, _, _ := get.Call(0, uintptr(unsafe.Pointer(&size)), 0, uintptr(family), uintptr(tcpTableOwnerPidAll), 0)
	if result != uintptr(windows.ERROR_INSUFFICIENT_BUFFER) || size == 0 || size > 16<<20 {
		return nil, fmt.Errorf("Could not inspect Windows TCP listeners: %w", windows.Errno(result))
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	data := make([]byte, size)
	result, _, _ = get.Call(uintptr(unsafe.Pointer(&data[0])), uintptr(unsafe.Pointer(&size)), 0, uintptr(family), uintptr(tcpTableOwnerPidAll), 0)
	if result != 0 {
		return nil, fmt.Errorf("Could not read Windows TCP listeners: %w", windows.Errno(result))
	}
	return data[:size], nil
}

func windowsPort(value uint32) uint16 {
	return uint16(byte(value))<<8 | uint16(byte(value>>8))
}

func windowsProcessParents() (map[uint32]windows.ProcessEntry32, error) {
	snapshot, err := windows.CreateToolhelp32Snapshot(th32csSnapProcess, 0)
	if err != nil {
		return nil, err
	}
	defer windows.CloseHandle(snapshot)
	entry := windows.ProcessEntry32{Size: uint32(unsafe.Sizeof(windows.ProcessEntry32{}))}
	if err := windows.Process32First(snapshot, &entry); err != nil {
		return nil, err
	}
	result := map[uint32]windows.ProcessEntry32{}
	for {
		result[entry.ProcessID] = entry
		if err := windows.Process32Next(snapshot, &entry); err != nil {
			if err == windows.ERROR_NO_MORE_FILES {
				return result, nil
			}
			return nil, err
		}
	}
}

func windowsProcessName(pid uint32, processes map[uint32]windows.ProcessEntry32) string {
	entry := processes[pid]
	return strings.TrimSuffix(windows.UTF16ToString(entry.ExeFile[:]), ".exe")
}

func assignOwned(rows []Port, processes map[uint32]windows.ProcessEntry32, owners map[int]resources.Owner, workspaceID string) {
	for i := range rows {
		pid, err := strconv.Atoi(rows[i].PID)
		if err != nil {
			continue
		}
		seen := map[uint32]bool{}
		for current := uint32(pid); current != 0 && !seen[current]; {
			seen[current] = true
			if owner, ok := owners[int(current)]; ok && owner.Kind == "Terminal" && owner.Workspace == workspaceID && workspaceID != "" {
				rows[i].Workspace = true
				break
			}
			entry, ok := processes[current]
			if !ok || entry.ParentProcessID == current {
				break
			}
			current = entry.ParentProcessID
		}
	}
}
