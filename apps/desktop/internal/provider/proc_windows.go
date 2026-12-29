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

var ntResumeProcess = windows.NewLazySystemDLL("ntdll.dll").NewProc("NtResumeProcess")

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
	if err = setJobKillOnClose(job, true); err != nil {
		windows.CloseHandle(job)
		return err
	}
	if cmd.SysProcAttr == nil {
		setProcessGroup(cmd)
	}
	cmd.SysProcAttr.CreationFlags |= windows.CREATE_SUSPENDED
	if cmd.SysProcAttr.ParentProcess, err = agentParentProcess(); err != nil {
		windows.CloseHandle(job)
		return err
	}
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
		if setupErr = windows.DuplicateHandle(current, windows.Handle(h), current, &wait, windows.SYNCHRONIZE, false, 0); setupErr != nil {
			return
		}
		setupErr = resumeProcess(windows.Handle(h))
	})
	if err == nil {
		err = setupErr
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
	if err = setJobKillOnClose(job, true); err != nil {
		release()
		return nil, err
	}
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
	var setupErr error
	err = cmd.Process.WithHandle(func(h uintptr) {
		if setupErr = windows.AssignProcessToJobObject(job, windows.Handle(h)); setupErr != nil {
			return
		}
		if setupErr = resumeProcess(windows.Handle(h)); setupErr != nil {
			return
		}
		setupErr = setJobKillOnClose(job, false)
	})
	if err == nil {
		err = setupErr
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

func resumeProcess(process windows.Handle) error {
	status, _, _ := ntResumeProcess.Call(uintptr(process))
	if status != 0 {
		return windows.NTStatus(uint32(status))
	}
	return nil
}

func setJobKillOnClose(job windows.Handle, enabled bool) error {
	var limits windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION
	if enabled {
		limits.BasicLimitInformation.LimitFlags = windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
	}
	_, err := windows.SetInformationJobObject(job, windows.JobObjectExtendedLimitInformation, uintptr(unsafe.Pointer(&limits)), uint32(unsafe.Sizeof(limits)))
	return err
}
