//go:build windows

package pty

import (
	"encoding/binary"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

var createProcessW = windows.NewLazySystemDLL("kernel32.dll").NewProc("CreateProcessW")
var setConsoleCtrlHandler = windows.NewLazySystemDLL("kernel32.dll").NewProc("SetConsoleCtrlHandler")
var updateProcThreadAttribute = windows.NewLazySystemDLL("kernel32.dll").NewProc("UpdateProcThreadAttribute")

func start(spec Spec, notify func(Event), stateDir ...string) (*session, error) {
	var err error
	shell := spec.Shell
	if shell == "" {
		shell = os.Getenv("SOVIFF_TERMINAL_SHELL")
	}
	if shell == "" {
		shell = filepath.Join(os.Getenv("WINDIR"), "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
		if _, err := os.Stat(shell); err != nil {
			if p, lookupErr := exec.LookPath("pwsh.exe"); lookupErr == nil {
				shell = p
			} else if p, lookupErr = exec.LookPath("pwsh"); lookupErr == nil {
				shell = p
			} else {
				shell = os.Getenv("COMSPEC")
			}
		}
	}
	if !filepath.IsAbs(shell) {
		return nil, errors.New("Shell must be an absolute path")
	}
	args := append([]string(nil), spec.Args...)
	base := strings.ToLower(filepath.Base(shell))
	if strings.EqualFold(base, "cmd.exe") || strings.EqualFold(base, "powershell.exe") || strings.EqualFold(base, "pwsh.exe") {
		filtered := args[:0]
		for _, arg := range args {
			if arg != "-l" {
				filtered = append(filtered, arg)
			}
		}
		args = filtered
	}
	if spec.Script != "" {
		bash, lookupErr := gitBashPath()
		if lookupErr != nil {
			return nil, errors.New("Install Git for Windows to run trusted Bash setup and archive scripts")
		}
		shell, err = filepath.Abs(bash)
		if err != nil {
			return nil, err
		}
		args = []string{"--noprofile", "--norc", "-lc", spec.Script}
	}
	cmdline, err := windows.UTF16FromString(windows.ComposeCommandLine(append([]string{shell}, args...)))
	if err != nil {
		return nil, err
	}
	app, err := windows.UTF16PtrFromString(shell)
	if err != nil {
		return nil, err
	}
	cwd := spec.Cwd
	if cwd == "" {
		cwd, _ = os.Getwd()
	}
	spec.Cwd = cwd
	cwdPtr, err := windows.UTF16PtrFromString(cwd)
	if err != nil {
		return nil, err
	}
	env := terminalEnvironmentBlock(terminalEnvironment(spec))
	sa := windows.SecurityAttributes{Length: uint32(unsafe.Sizeof(windows.SecurityAttributes{})), InheritHandle: 1}
	var inRead, inWrite, outRead, outWrite windows.Handle
	if err = windows.CreatePipe(&inRead, &inWrite, &sa, 0); err != nil {
		return nil, err
	}
	cleanup := func() {
		for _, handle := range []*windows.Handle{&inRead, &inWrite, &outRead, &outWrite} {
			if *handle != 0 {
				_ = windows.CloseHandle(*handle)
				*handle = 0
			}
		}
	}
	if err = windows.CreatePipe(&outRead, &outWrite, &sa, 0); err != nil {
		cleanup()
		return nil, err
	}
	windows.CloseOnExec(inWrite)
	windows.CloseOnExec(outRead)
	var pseudo windows.Handle
	if err = windows.CreatePseudoConsole(windows.Coord{X: 80, Y: 24}, inRead, outWrite, 0, &pseudo); err != nil {
		cleanup()
		return nil, err
	}
	windows.CloseHandle(inRead)
	inRead = 0
	windows.CloseHandle(outWrite)
	outWrite = 0
	attrs, err := windows.NewProcThreadAttributeList(1)
	if err != nil {
		windows.ClosePseudoConsole(pseudo)
		cleanup()
		return nil, err
	}
	defer attrs.Delete()
	r, _, callErr := updateProcThreadAttribute.Call(uintptr(unsafe.Pointer(attrs.List())), 0, windows.PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE, uintptr(pseudo), unsafe.Sizeof(pseudo), 0, 0)
	if r == 0 {
		windows.ClosePseudoConsole(pseudo)
		cleanup()
		if callErr != syscall.Errno(0) {
			return nil, callErr
		}
		return nil, errors.New("Could not attach the pseudoconsole")
	}
	startup := windows.StartupInfoEx{StartupInfo: windows.StartupInfo{Cb: uint32(unsafe.Sizeof(windows.StartupInfoEx{})), Flags: windows.STARTF_USESTDHANDLES}, ProcThreadAttributeList: attrs.List()}
	job, err := windows.CreateJobObject(nil, nil)
	if err != nil {
		windows.ClosePseudoConsole(pseudo)
		cleanup()
		return nil, err
	}
	limits := windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION{}
	limits.BasicLimitInformation.LimitFlags = windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
	if _, err = windows.SetInformationJobObject(job, windows.JobObjectExtendedLimitInformation, uintptr(unsafe.Pointer(&limits)), uint32(unsafe.Sizeof(limits))); err != nil {
		windows.CloseHandle(job)
		windows.ClosePseudoConsole(pseudo)
		cleanup()
		return nil, err
	}
	_, _, _ = setConsoleCtrlHandler.Call(0, 0)
	var proc windows.ProcessInformation
	r, _, callErr = createProcessW.Call(uintptr(unsafe.Pointer(app)), uintptr(unsafe.Pointer(&cmdline[0])), 0, 0, 0, windows.EXTENDED_STARTUPINFO_PRESENT|windows.CREATE_UNICODE_ENVIRONMENT|windows.CREATE_SUSPENDED, uintptr(unsafe.Pointer(&env[0])), uintptr(unsafe.Pointer(cwdPtr)), uintptr(unsafe.Pointer(&startup)), uintptr(unsafe.Pointer(&proc)))
	if r == 0 {
		windows.CloseHandle(job)
		windows.ClosePseudoConsole(pseudo)
		cleanup()
		if callErr != syscall.Errno(0) {
			return nil, callErr
		}
		return nil, errors.New("Could not start shell")
	}
	if err = windows.AssignProcessToJobObject(job, proc.Process); err != nil {
		windows.TerminateProcess(proc.Process, 1)
		windows.CloseHandle(proc.Thread)
		windows.CloseHandle(proc.Process)
		windows.CloseHandle(job)
		windows.ClosePseudoConsole(pseudo)
		cleanup()
		return nil, err
	}
	if _, err = windows.ResumeThread(proc.Thread); err != nil {
		windows.TerminateJobObject(job, 1)
		windows.CloseHandle(proc.Thread)
		windows.CloseHandle(proc.Process)
		windows.CloseHandle(job)
		windows.ClosePseudoConsole(pseudo)
		cleanup()
		return nil, err
	}
	windows.CloseHandle(proc.Thread)
	out := os.NewFile(uintptr(outRead), "conpty-output")
	in := os.NewFile(uintptr(inWrite), "conpty-input")
	s := &session{info: Info{PID: int(proc.ProcessId), Spec: spec, Created: time.Now().UnixNano()}, file: in, output: out, outputDone: make(chan struct{}), process: proc.Process, job: job, pseudo: pseudo, pid: int(proc.ProcessId), history: make([]byte, capacity(spec.Scrollback)), change: make(chan struct{}), done: make(chan struct{}), consumers: map[*flowConsumer]struct{}{}, flowCh: make(chan struct{}, 1)}
	if spec.Log != "" {
		if err = os.MkdirAll(filepath.Dir(spec.Log), 0700); err == nil {
			s.logFile, err = os.OpenFile(spec.Log, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0600)
		}
		if err != nil {
			windows.TerminateJobObject(job, 1)
			_, _ = windows.WaitForSingleObject(proc.Process, windows.INFINITE)
			windows.CloseHandle(proc.Process)
			windows.CloseHandle(job)
			windows.ClosePseudoConsole(pseudo)
			in.Close()
			out.Close()
			return nil, err
		}
	}
	s.startWriteDrainer()
	go s.pump(notify)
	go s.waitProcess(notify)
	if spec.Command != "" {
		if err = s.enqueueWrite([]byte(spec.Command + "\r\n")); err != nil {
			s.stop()
			return nil, err
		}
	}
	return s, nil
}

func terminalEnvironment(spec Spec) []string {
	values := map[string]string{}
	for _, v := range os.Environ() {
		k, _, ok := strings.Cut(v, "=")
		if ok {
			values[strings.ToLower(k)] = v
		}
	}
	values["term"] = "TERM=xterm-256color"
	values["colorterm"] = "COLORTERM=truecolor"
	values["term_program"] = "TERM_PROGRAM=Soviff"
	values["soviff_workspace_path"] = "SOVIFF_WORKSPACE_PATH=" + spec.Cwd
	values["soviff_terminal_id"] = "SOVIFF_TERMINAL_ID=" + spec.ID
	if values["lang"] == "" {
		values["lang"] = "LANG=en_US.UTF-8"
	}
	for _, v := range spec.Env {
		k, _, ok := strings.Cut(v, "=")
		if ok {
			values[strings.ToLower(k)] = v
		}
	}
	keys := make([]string, 0, len(values))
	for k := range values {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	out := make([]string, 0, len(keys))
	for _, k := range keys {
		out = append(out, values[k])
	}
	return out
}

func gitBashPath() (string, error) {
	candidates := []string{}
	if git, err := exec.LookPath("git.exe"); err == nil {
		root := filepath.Dir(filepath.Dir(git))
		candidates = append(candidates, filepath.Join(root, "bin", "bash.exe"))
	}
	for _, root := range []string{os.Getenv("ProgramFiles"), os.Getenv("ProgramFiles(x86)"), filepath.Join(os.Getenv("LOCALAPPDATA"), "Programs")} {
		if root != "" {
			candidates = append(candidates, filepath.Join(root, "Git", "bin", "bash.exe"))
		}
	}
	for _, candidate := range candidates {
		if info, err := os.Stat(candidate); err == nil && info.Mode().IsRegular() {
			return candidate, nil
		}
	}
	return "", errors.New("Install Git for Windows to run trusted Bash setup and archive scripts")
}

func terminalEnvironmentBlock(values []string) []uint16 {
	var block []uint16
	for _, value := range values {
		encoded, err := windows.UTF16FromString(value)
		if err != nil {
			continue
		}
		block = append(block, encoded[:len(encoded)-1]...)
		block = append(block, 0)
	}
	return append(block, 0)
}

func (s *session) pump(notify func(Event)) {
	defer close(s.outputDone)
	defer s.output.Close()
	if s.logFile != nil {
		defer s.logFile.Close()
	}
	parser := controlParser{}
	buf := make([]byte, 65536)
	for {
		for {
			s.Lock()
			paused := s.shouldPauseLocked(time.Now())
			ch := s.flowCh
			s.Unlock()
			if !paused {
				break
			}
			select {
			case <-ch:
			case <-s.done:
				return
			case <-time.After(50 * time.Millisecond):
			}
		}
		s.reader.Lock()
		n, err := s.output.Read(buf)
		if n > 0 {
			if s.logFile != nil {
				_, _ = s.logFile.Write(buf[:n])
			}
			s.Lock()
			if notify != nil {
				parser.feed(buf[:n], func(t string) { s.info.ProcessTitle = t; notify(Event{ID: s.info.ID, Kind: "pty.title", Title: t}) }, func() { notify(Event{ID: s.info.ID, WorkspaceID: s.info.WorkspaceID, Kind: "pty.bell"}) }, func(dir string) { s.info.Cwd = dir })
			}
			s.append(buf[:n])
			s.signal()
			s.Unlock()
		}
		s.reader.Unlock()
		if err != nil {
			return
		}
	}
}

func (s *session) waitProcess(notify func(Event)) {
	_, _ = windows.WaitForSingleObject(s.process, windows.INFINITE)
	var code uint32
	_ = windows.GetExitCodeProcess(s.process, &code)
	_ = windows.CloseHandle(s.process)
	s.Lock()
	s.stopping = true
	job, console := s.job, s.pseudo
	s.job = 0
	s.pseudo = 0
	s.Unlock()
	s.signalFlow()
	_ = windows.CloseHandle(job)
	windows.ClosePseudoConsole(console)
	<-s.outputDone
	s.stopWriteDrainer()
	_ = s.file.Close()
	s.Lock()
	s.info.Exited = true
	s.info.Code = int(int32(code))
	if notify != nil {
		notify(Event{ID: s.info.ID, Kind: "pty.exited", Code: s.info.Code})
	}
	s.signal()
	close(s.done)
	s.Unlock()
}

func (s *session) stop() {
	s.Lock()
	if s.info.Exited {
		s.Unlock()
		return
	}
	s.stopping = true
	s.Unlock()
	s.signalFlow()
	_ = s.enqueueWrite([]byte{3})
	select {
	case <-s.done:
		return
	case <-time.After(2 * time.Second):
	}
	s.stopWriteDrainer()
	s.Lock()
	if s.job != 0 {
		_ = windows.TerminateJobObject(s.job, 1)
	}
	s.Unlock()
	<-s.done
}

func (s *session) action(op, data string, cols, rows uint16) error {
	s.Lock()
	exited := s.info.Exited || s.stopping
	if op == "input" {
		s.inputGeneration++
	}
	s.Unlock()
	if exited {
		return errors.New("Terminal exited")
	}
	switch op {
	case "input":
		return s.enqueueWrite([]byte(data))
	case "resize":
		if cols == 0 || rows == 0 || cols > 32767 || rows > 32767 {
			return errors.New("Invalid terminal size")
		}
		s.Lock()
		defer s.Unlock()
		if s.pseudo == 0 {
			return errors.New("Terminal exited")
		}
		return windows.ResizePseudoConsole(s.pseudo, windows.Coord{X: int16(cols), Y: int16(rows)})
	}
	return fmt.Errorf("Unknown terminal action %q", op)
}
func (s *session) foreground() string {
	name, child := s.inspectForeground()
	if !child || name == "" {
		s.foregroundPID = 0
		return ""
	}
	if s.foregroundPID == 0 {
		s.foregroundPID = s.pid
	}
	return name
}

func (s *session) inspectForeground() (string, bool) {
	if s.job == 0 || s.info.Exited {
		return "", false
	}
	ids := make([]byte, 8192)
	var returned uint32
	err := windows.QueryInformationJobObject(s.job, windows.JobObjectBasicProcessIdList, uintptr(unsafe.Pointer(&ids[0])), uint32(len(ids)), &returned)
	if err != nil {
		return "", false
	}
	count := int(binary.LittleEndian.Uint32(ids[4:8]))
	stride := int(unsafe.Sizeof(uintptr(0)))
	if limit := (len(ids) - 8) / stride; count > limit {
		count = limit
	}
	for i := 0; i < count; i++ {
		pid := int(*(*uintptr)(unsafe.Pointer(&ids[8+i*stride])))
		if pid == 0 || pid == s.pid {
			continue
		}
		h, openErr := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, uint32(pid))
		if openErr != nil {
			continue
		}
		buf := make([]uint16, 1024)
		n := uint32(len(buf))
		queryErr := windows.QueryFullProcessImageName(h, 0, &buf[0], &n)
		windows.CloseHandle(h)
		if queryErr == nil {
			return filepath.Base(windows.UTF16ToString(buf[:n])), true
		}
	}
	return "", false
}
