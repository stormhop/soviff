package setup

import (
	"errors"
	"fmt"
	"os/exec"
	"path/filepath"
	"strconv"
	"syscall"
	"time"

	"golang.org/x/sys/windows"
)

func (w *window) start() {
	job := &job{start: time.Now(), size: w.bytes, result: make(chan int, 1)}
	cmd := exec.Command(w.installer)
	cmd.SysProcAttr = &syscall.SysProcAttr{CmdLine: syscall.EscapeArg(w.installer) + w.workerOptions()}
	cmd.Stdout = job
	cmd.WaitDelay = 2 * time.Second
	cmd.Dir = filepath.Dir(w.installer)
	if err := cmd.Start(); err != nil {
		w.fail(2)
		return
	}
	if !w.uninstall {
		job.staging = filepath.Join(w.path, ".soviff-setup-"+strconv.Itoa(cmd.Process.Pid))
	}
	w.job = job
	w.show(running)
	setTimer.Call(w.hwnd, 1, 33, 0)
	go func() {
		code := 0
		if err := cmd.Wait(); err != nil && !errors.Is(err, exec.ErrWaitDelay) {
			code = cmd.ProcessState.ExitCode()
			if code <= 0 {
				code = 2
			}
		}
		job.result <- code
	}()
}

func (w *window) tick() {
	if w.job == nil {
		return
	}
	select {
	case code := <-w.job.result:
		killTimer.Call(w.hwnd, 1)
		w.job = nil
		if code == 0 {
			code = w.verifyFiles(w.bytes)
		}
		if code != 0 {
			w.fail(code)
		} else {
			w.exit = 0
			w.show(ready)
		}
	default:
		w.job.update(&w.model)
	}
	w.refresh()
}

func (w *window) activate(id action) {
	switch id {
	case minimize, minimizeButton:
		showWindow.Call(w.hwnd, 6)
	case cancel, closeWindow:
		if w.page != running {
			destroyWindow.Call(w.hwnd)
		}
		return
	case shortcut:
		w.desktop = !w.desktop
	case change:
		dir, err := pickFolder(w.hwnd, w.path)
		if err != nil {
			windows.MessageBox(windows.HWND(w.hwnd), utf16(fmt.Sprintf("Couldn’t open the folder picker. %v", err)), utf16("Soviff Setup"), windows.MB_ICONERROR)
		} else if dir != "" {
			w.path = destination(dir)
		}
	case primary:
		switch w.page {
		case failed:
			if w.issue.retry {
				w.start()
			} else if w.exit == 0 {
				w.show(ready)
			} else {
				w.show(setup)
			}
		case setup:
			w.start()
		case ready:
			if w.uninstall {
				destroyWindow.Call(w.hwnd)
				return
			}
			cmd := exec.Command(filepath.Join(w.path, product))
			cmd.Dir = w.path
			if err := cmd.Start(); err != nil {
				w.fail(16)
			} else {
				cmd.Process.Release()
				destroyWindow.Call(w.hwnd)
				return
			}
		}
	}
	w.refresh()
}
