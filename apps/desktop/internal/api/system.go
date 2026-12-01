package api

import (
	"errors"
	"os/exec"
	"runtime"
	"strings"
)

func openInTarget(repo, target string) error {
	root, err := Root(repo)
	if err != nil {
		return err
	}
	t := strings.ToLower(strings.TrimSpace(target))
	if runtime.GOOS == "darwin" {
		switch t {
		case "finder":
			return exec.Command("open", root).Start()
		case "terminal":
			return exec.Command("open", "-a", "Terminal", root).Start()
		case "goland":
			return exec.Command("open", "-a", "GoLand", root).Start()
		case "vscode":
			return exec.Command("open", "-a", "Visual Studio Code", root).Start()
		case "zed":
			return exec.Command("open", "-a", "Zed", root).Start()
		case "cursor":
			return exec.Command("open", "-a", "Cursor", root).Start()
		default:
			return errors.New("Unsupported open target")
		}
	}
	if runtime.GOOS == "linux" {
		switch t {
		case "finder":
			return exec.Command("xdg-open", root).Start()
		case "vscode":
			return exec.Command("code", root).Start()
		case "zed":
			return exec.Command("zed", root).Start()
		case "cursor":
			return exec.Command("cursor", root).Start()
		case "goland":
			return exec.Command("goland", root).Start()
		case "terminal":
			return exec.Command("x-terminal-emulator", "--working-directory="+root).Start()
		default:
			return errors.New("Unsupported open target")
		}
	}
	return errors.New("Open in external app is not supported on this OS")
}
