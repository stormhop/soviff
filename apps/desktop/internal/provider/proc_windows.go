//go:build windows

package provider

import (
	"os"
	"os/exec"
	"sync/atomic"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
)

const createNoWindow = 0x08000000

func setProcessGroup(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{
		HideWindow:    true,
		CreationFlags: createNoWindow,
	}
}

func killProcessGroup(proc *os.Process) error {
	if proc == nil {
		return os.ErrProcessDone
	}
	return proc.Kill()
}

func startAgentProcess(cmd *exec.Cmd) error {
	job, err := windows.CreateJobObject(nil, nil)
	if err != nil {
		return err
	}
	var limits windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION
	limits.BasicLimitInformation.LimitFlags = windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
	if _, err = windows.SetInformationJobObject(job, windows.JobObjectExtendedLimitInformation, uintptr(unsafe.Pointer(&limits)), uint32(unsafe.Sizeof(limits))); err != nil {
		windows.CloseHandle(job)
		return err
	}
	if cmd.SysProcAttr == nil {
		setProcessGroup(cmd)
	}
	cmd.SysProcAttr.CreationFlags |= windows.CREATE_SUSPENDED
	if err = cmd.Start(); err != nil {
		windows.CloseHandle(job)
		return err
	}
	var wait windows.Handle
	var setupErr error
	err = cmd.Process.WithHandle(func(h uintptr) {
		if setupErr = windows.AssignProcessToJobObject(job, windows.Handle(h)); setupErr != nil {
			return
		}
		current := windows.CurrentProcess()
		setupErr = windows.DuplicateHandle(current, windows.Handle(h), current, &wait, windows.SYNCHRONIZE, false, 0)
	})
	if err == nil {
		err = setupErr
	}
	if err == nil {
		err = resumeAgentThread(uint32(cmd.Process.Pid))
	}
	if err != nil {
		_ = cmd.Process.Kill()
		windows.CloseHandle(job)
		if wait != 0 {
			windows.CloseHandle(wait)
		}
		_ = cmd.Wait()
		return err
	}
	go func() {
		defer windows.CloseHandle(job)
		defer windows.CloseHandle(wait)
		_, _ = windows.WaitForSingleObject(wait, windows.INFINITE)
	}()
	return nil
}

func StartCancellable(cmd *exec.Cmd) (func(), error) {
	job, err := windows.CreateJobObject(nil, nil)
	if err != nil {
		return nil, err
	}
	release := func() { windows.CloseHandle(job) }
	if cmd.SysProcAttr == nil {
		setProcessGroup(cmd)
	}
	cmd.SysProcAttr.CreationFlags |= windows.CREATE_SUSPENDED
	var cancelled atomic.Bool
	if cmd.Cancel != nil {
		cmd.Cancel = func() error {
			cancelled.Store(true)
			err := windows.TerminateJobObject(job, 1)
			if killErr := cmd.Process.Kill(); killErr == nil {
				err = nil
			}
			return err
		}
	}
	if err = cmd.Start(); err != nil {
		release()
		return nil, err
	}
	var assignErr error
	err = cmd.Process.WithHandle(func(h uintptr) {
		assignErr = windows.AssignProcessToJobObject(job, windows.Handle(h))
	})
	if err == nil {
		err = assignErr
	}
	if err == nil {
		err = resumeAgentThread(uint32(cmd.Process.Pid))
	}
	if err != nil {
		_ = cmd.Process.Kill()
		if cancelled.Load() {
			return release, nil
		}
		_ = cmd.Wait()
		release()
		return nil, err
	}
	return release, nil
}

func resumeAgentThread(pid uint32) error {
	snapshot, err := windows.CreateToolhelp32Snapshot(windows.TH32CS_SNAPTHREAD, 0)
	if err != nil {
		return err
	}
	defer windows.CloseHandle(snapshot)
	thread := windows.ThreadEntry32{Size: uint32(unsafe.Sizeof(windows.ThreadEntry32{}))}
	for err = windows.Thread32First(snapshot, &thread); err == nil; err = windows.Thread32Next(snapshot, &thread) {
		if thread.OwnerProcessID != pid {
			continue
		}
		handle, e := windows.OpenThread(windows.THREAD_SUSPEND_RESUME, false, thread.ThreadID)
		if e != nil {
			return e
		}
		defer windows.CloseHandle(handle)
		_, e = windows.ResumeThread(handle)
		return e
	}
	return err
}
