//go:build windows

package resources

import (
	"context"
	"runtime"
	"sort"
	"sync"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

const (
	processQueryLimitedInformation = 0x1000
	processVMRead                  = 0x0010
	th32csSnapProcess              = 0x00000002
)

type processMemoryCounters struct {
	Size                       uint32
	PageFaultCount             uint32
	PeakWorkingSetSize         uintptr
	WorkingSetSize             uintptr
	QuotaPeakPagedPoolUsage    uintptr
	QuotaPagedPoolUsage        uintptr
	QuotaPeakNonPagedPoolUsage uintptr
	QuotaNonPagedPoolUsage     uintptr
	PagefileUsage              uintptr
	PeakPagefileUsage          uintptr
	PrivateUsage               uintptr
}

type memoryStatusEx struct {
	Length               uint32
	MemoryLoad           uint32
	TotalPhys            uint64
	AvailPhys            uint64
	TotalPageFile        uint64
	AvailPageFile        uint64
	TotalVirtual         uint64
	AvailVirtual         uint64
	AvailExtendedVirtual uint64
}

type cpuSample struct {
	total int64
	at    time.Time
}

var processSamples = struct {
	sync.Mutex
	values map[uint32]cpuSample
}{values: map[uint32]cpuSample{}}

func Read(ctx context.Context, root int, owners map[int]Owner) (Snapshot, error) {
	if err := ctx.Err(); err != nil {
		return Snapshot{}, err
	}
	snapshot, err := windows.CreateToolhelp32Snapshot(th32csSnapProcess, 0)
	if err != nil {
		return Snapshot{}, err
	}
	defer windows.CloseHandle(snapshot)
	entry := windows.ProcessEntry32{Size: uint32(unsafe.Sizeof(windows.ProcessEntry32{}))}
	if err := windows.Process32First(snapshot, &entry); err != nil {
		return Snapshot{}, err
	}
	children := map[int][]int{}
	nodes := map[int]Process{}
	now := time.Now()
	processSamples.Lock()
	defer processSamples.Unlock()
	seen := map[uint32]bool{}
	psapi := windows.NewLazySystemDLL("psapi.dll")
	getMemory := psapi.NewProc("GetProcessMemoryInfo")
	for {
		if err := ctx.Err(); err != nil {
			return Snapshot{}, err
		}
		pid := entry.ProcessID
		seen[pid] = true
		item := Process{PID: int(pid), Parent: int(entry.ParentProcessID), Name: windows.UTF16ToString(entry.ExeFile[:])}
		process, openErr := windows.OpenProcess(processQueryLimitedInformation|processVMRead, false, pid)
		if openErr == nil {
			var counters processMemoryCounters
			counters.Size = uint32(unsafe.Sizeof(counters))
			if result, _, _ := getMemory.Call(uintptr(process), uintptr(unsafe.Pointer(&counters)), uintptr(counters.Size)); result != 0 {
				item.RSS = int64(counters.WorkingSetSize)
			}
			var created, exited, kernel, user windows.Filetime
			if windows.GetProcessTimes(process, &created, &exited, &kernel, &user) == nil {
				total := kernel.Nanoseconds() + user.Nanoseconds()
				if previous, ok := processSamples.values[pid]; ok && now.After(previous.at) && total >= previous.total {
					item.CPU = float64(total-previous.total) / float64(now.Sub(previous.at).Nanoseconds()) * 100 / float64(runtime.NumCPU())
				}
				processSamples.values[pid] = cpuSample{total: total, at: now}
			}
			windows.CloseHandle(process)
		}
		nodes[item.PID] = item
		children[item.Parent] = append(children[item.Parent], item.PID)
		if err := windows.Process32Next(snapshot, &entry); err != nil {
			if err == windows.ERROR_NO_MORE_FILES {
				break
			}
			return Snapshot{}, err
		}
	}
	for pid := range processSamples.values {
		if !seen[pid] {
			delete(processSamples.values, pid)
		}
	}
	result := Snapshot{}
	visited := map[int]bool{}
	var walk func(int, int, Owner)
	walk = func(pid, depth int, owner Owner) {
		if visited[pid] {
			return
		}
		process, ok := nodes[pid]
		if !ok {
			return
		}
		visited[pid] = true
		if next, exists := owners[pid]; exists {
			owner = next
		}
		process.Owner = owner
		process.Depth = depth
		result.Processes = append(result.Processes, process)
		result.CPU += process.CPU
		result.RSS += process.RSS
		for _, child := range children[pid] {
			walk(child, depth+1, owner)
		}
	}
	walk(root, 0, Owner{})
	ownerPIDs := make([]int, 0, len(owners))
	for pid := range owners {
		ownerPIDs = append(ownerPIDs, pid)
	}
	sort.Ints(ownerPIDs)
	for _, pid := range ownerPIDs {
		walk(pid, 0, Owner{})
	}
	status := memoryStatusEx{Length: uint32(unsafe.Sizeof(memoryStatusEx{}))}
	kernel32 := windows.NewLazySystemDLL("kernel32.dll")
	globalMemory := kernel32.NewProc("GlobalMemoryStatusEx")
	if ok, _, _ := globalMemory.Call(uintptr(unsafe.Pointer(&status))); ok != 0 {
		result.TotalMemory = int64(status.TotalPhys)
		result.Pressure = "Normal"
		if status.MemoryLoad >= 95 {
			result.Pressure = "Critical"
		} else if status.MemoryLoad >= 85 {
			result.Pressure = "Warning"
		}
	}
	return result, nil
}
