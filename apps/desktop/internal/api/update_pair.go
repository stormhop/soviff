package api

import (
	"archive/zip"
	"context"
	"debug/pe"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
)

var updatePairMu sync.Mutex
var pairNames = [...]string{"soviff.exe", "soviff-desktop.exe"}

func unpackWindowsPair(archive, dest string) error {
	z, err := zip.OpenReader(archive)
	if err != nil {
		return err
	}
	defer z.Close()
	if len(z.File) != len(pairNames) {
		return errors.New("Expected desktop and CLI executables")
	}
	for _, entry := range z.File {
		if entry.Name != pairNames[0] && entry.Name != pairNames[1] {
			return errors.New("Unexpected file in Windows update")
		}
	}
	for _, name := range pairNames {
		file, err := z.Open(name)
		if err != nil {
			return err
		}
		defer file.Close()
		info, err := file.Stat()
		if err != nil || !info.Mode().IsRegular() || info.Size() == 0 || info.Size() > maxUpdateDownloadSize {
			return errors.New("Invalid Windows executable in update")
		}
		out, err := os.OpenFile(filepath.Join(dest, name), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0700)
		if err != nil {
			return err
		}
		n, err := io.Copy(out, io.LimitReader(file, maxUpdateDownloadSize+1))
		if err == nil {
			err = out.Sync()
		}
		closeErr := out.Close()
		if err != nil {
			return err
		}
		if closeErr != nil {
			return closeErr
		}
		if n != info.Size() {
			return errors.New("Invalid Windows update size")
		}
	}
	return nil
}

func checkWindowsPair(ctx context.Context, dir, version string) error {
	machine := map[string]uint16{"amd64": pe.IMAGE_FILE_MACHINE_AMD64, "arm64": pe.IMAGE_FILE_MACHINE_ARM64}[runtime.GOARCH]
	for _, name := range pairNames {
		path := filepath.Join(dir, name)
		binary, err := pe.Open(path)
		if err != nil {
			return err
		}
		binary.Close()
		if machine == 0 || binary.Machine != machine {
			return fmt.Errorf("Wrong Windows architecture for %s", name)
		}
		probe, cancel := context.WithTimeout(ctx, 10*time.Second)
		cmd := exec.CommandContext(probe, path, "--version")
		hideCmdWindow(cmd)
		data, err := cmd.Output()
		cancel()
		if err != nil || strings.TrimSpace(string(data)) != "soviff "+version {
			return fmt.Errorf("Unexpected version of %s", name)
		}
	}
	return nil
}

func replaceWindowsPair(dir, stage, backup string, verify func() error) (err error) {
	for _, name := range pairNames {
		if info, e := os.Lstat(filepath.Join(dir, name)); e != nil || !info.Mode().IsRegular() {
			return fmt.Errorf("Missing installation file %s", name)
		}
	}
	if err = os.Mkdir(backup, 0700); err != nil {
		return err
	}
	var moved []string
	defer func() {
		if err == nil {
			return
		}
		for i := len(moved) - 1; i >= 0; i-- {
			name := moved[i]
			old := filepath.Join(backup, name)
			target := filepath.Join(dir, name)
			if e := os.Rename(old, target); e != nil {
				err = errors.Join(err, fmt.Errorf("Previous %s retained at %s: %w", name, old, e))
			}
		}
		_ = os.Remove(backup)
	}()
	for _, name := range pairNames {
		target := filepath.Join(dir, name)
		if err = os.Rename(target, filepath.Join(backup, name)); err != nil {
			return err
		}
		moved = append(moved, name)
		if err = os.Rename(filepath.Join(stage, name), target); err != nil {
			return err
		}
	}
	return verify()
}

func applyWindowsPair(ctx context.Context, archive, version string) error {
	updatePairMu.Lock()
	defer updatePairMu.Unlock()
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	if !strings.EqualFold(filepath.Base(exe), pairNames[1]) {
		return errors.New("Update the complete Soviff installation")
	}
	dir := filepath.Dir(exe)
	stage, err := os.MkdirTemp(dir, ".soviff-update-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(stage)
	if err = unpackWindowsPair(archive, stage); err != nil {
		return err
	}
	if err = checkWindowsPair(ctx, stage, version); err != nil {
		return err
	}
	backup := filepath.Join(dir, ".soviff-previous")
	if err = replaceWindowsPair(dir, stage, backup, func() error {
		if err := checkWindowsPair(ctx, dir, version); err != nil {
			return err
		}
		return os.WriteFile(filepath.Join(backup, "installed-version"), []byte(version), 0600)
	}); err != nil {
		return err
	}
	return nil
}

func ConfirmWindowsUpdate() {
	if runtime.GOOS != "windows" || IsDevBuild() || runningAsPackagedApp() {
		return
	}
	updatePairMu.Lock()
	defer updatePairMu.Unlock()
	exe, err := os.Executable()
	if err != nil || !strings.EqualFold(filepath.Base(exe), pairNames[1]) {
		return
	}
	backup := filepath.Join(filepath.Dir(exe), ".soviff-previous")
	info, err := os.Lstat(backup)
	if err != nil || !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
		return
	}
	root, err := os.OpenRoot(backup)
	if err != nil {
		return
	}
	defer root.Close()
	data, err := root.ReadFile("installed-version")
	if err != nil || string(data) != AppVersion() {
		return
	}
	for _, name := range pairNames {
		if err = root.Remove(name); err != nil && !os.IsNotExist(err) {
			return
		}
	}
	if root.Remove("installed-version") == nil {
		root.Close()
		_ = os.Remove(backup)
	}
}
