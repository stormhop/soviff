//go:build windows

package provider

import (
	"path/filepath"
	"sync"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
)

var agentParent struct {
	sync.Mutex
	process, job windows.Handle
}

func agentParentProcess() (syscall.Handle, error) {
	agentParent.Lock()
	defer agentParent.Unlock()
	if agentParent.process != 0 {
		if status, err := windows.WaitForSingleObject(agentParent.process, 0); err == nil && status == uint32(windows.WAIT_TIMEOUT) {
			return syscall.Handle(agentParent.process), nil
		}
		windows.CloseHandle(agentParent.process)
		windows.CloseHandle(agentParent.job)
		agentParent.process, agentParent.job = 0, 0
	}
	process, job, err := createAgentParent()
	if err != nil {
		return 0, err
	}
	agentParent.process, agentParent.job = process, job
	return syscall.Handle(process), nil
}

func createAgentParent() (windows.Handle, windows.Handle, error) {
	system, err := windows.GetSystemDirectory()
	if err != nil {
		return 0, 0, err
	}
	binary, err := windows.UTF16PtrFromString(filepath.Join(system, "cmd.exe"))
	if err != nil {
		return 0, 0, err
	}
	directory, err := windows.UTF16PtrFromString(system)
	if err != nil {
		return 0, 0, err
	}
	job, err := windows.CreateJobObject(nil, nil)
	if err != nil {
		return 0, 0, err
	}
	if err = setJobKillOnClose(job, true); err != nil {
		windows.CloseHandle(job)
		return 0, 0, err
	}
	startup := windows.StartupInfo{Cb: uint32(unsafe.Sizeof(windows.StartupInfo{}))}
	var info windows.ProcessInformation
	if err = windows.CreateProcess(binary, nil, nil, nil, false, windows.CREATE_SUSPENDED|createNoWindow, nil, directory, &startup, &info); err != nil {
		windows.CloseHandle(job)
		return 0, 0, err
	}
	windows.CloseHandle(info.Thread)
	if err = windows.AssignProcessToJobObject(job, info.Process); err != nil {
		_ = windows.TerminateProcess(info.Process, 1)
		windows.CloseHandle(info.Process)
		windows.CloseHandle(job)
		return 0, 0, err
	}
	return info.Process, job, nil
}
