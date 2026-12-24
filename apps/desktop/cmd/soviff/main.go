package main

import (
	"context"
	"encoding/json"
	"fmt"
	"github.com/stormhop/soviff/apps/desktop/internal/orchestration"
	"github.com/stormhop/soviff/apps/desktop/internal/state"
	"os"
	"path/filepath"
	"runtime"
	"strings"
)

func run(args []string) orchestration.Receipt {
	var words []string
	help := len(args) == 0
	flags := orchestration.Flags{}
	for i := 0; i < len(args); i++ {
		arg := args[i]
		if arg == "help" || arg == "-h" || arg == "--help" {
			help = true
			continue
		}
		if !strings.HasPrefix(arg, "--") {
			words = append(words, arg)
			continue
		}
		key, value, has := strings.Cut(arg[2:], "=")
		if !has {
			if orchestration.BooleanFlag(key) {
				value = "true"
			} else {
				if i+1 >= len(args) || strings.HasPrefix(args[i+1], "--") {
					return orchestration.Failed(orchestration.Fail("invalid_argument", "Missing value for --"+key))
				}
				i++
				value = args[i]
			}
		}
		if _, exists := flags[key]; exists {
			return orchestration.Failed(orchestration.Fail("invalid_argument", "Duplicate --"+key))
		}
		flags[key] = value
	}
	method := strings.Join(words, ".")
	if method == "skills.get.soviff-orchestration" {
		method = "skills.get.orchestration"
	}
	if help {
		usage, err := orchestration.Help(method)
		if err != nil {
			return orchestration.Failed(err)
		}
		return orchestration.Receipt{OK: true, Result: usage}
	}
	for _, key := range []string{"body", "spec"} {
		if file, ok := flags[key+"-file"]; ok {
			if _, duplicate := flags[key]; duplicate {
				return orchestration.Failed(orchestration.Fail("invalid_argument", "Duplicate --"+key))
			}
			b, err := os.ReadFile(file)
			if err != nil {
				return orchestration.Failed(err)
			}
			delete(flags, key+"-file")
			flags[key] = string(b)
		}
	}
	if err := orchestration.Validate(method, flags); err != nil {
		return orchestration.Failed(err)
	}
	if method == "skills.get.orchestration" {
		s, err := orchestration.Guide(flags)
		if err != nil {
			return orchestration.Failed(err)
		}
		return orchestration.Receipt{OK: true, Result: s}
	}
	if service := strings.TrimPrefix(method, "skills.get."); service != method {
		s, err := orchestration.ServiceGuide(service)
		if err != nil {
			return orchestration.Failed(err)
		}
		return orchestration.Receipt{OK: true, Result: s}
	}
	flags["cwd"], _ = os.Getwd()
	path := os.Getenv("SOVIFF_RUNTIME_SOCKET")
	if path == "" {
		store, err := state.NewStore()
		if err != nil {
			return orchestration.Failed(err)
		}
		path = orchestration.RuntimePath(store.Dir)
	}
	return orchestration.Call(context.Background(), path, os.Getenv("SOVIFF_CALLER_TOKEN"), strings.Join(words, "."), flags)
}

var cliVersion = "dev"

func main() {
	if runtime.GOOS == "windows" {
		exe, _ := os.Executable()
		if strings.EqualFold(filepath.Base(exe), "soviff-login-browser.exe") {
			if captureLoginURL(exe, os.Args[1:]) != nil {
				os.Exit(1)
			}
			return
		}
	}
	if len(os.Args) == 2 && (os.Args[1] == "--version" || os.Args[1] == "-v") {
		fmt.Println("soviff " + cliVersion)
		return
	}
	r := run(os.Args[1:])
	jsonMode := false
	for _, arg := range os.Args[1:] {
		if arg == "--json" {
			jsonMode = true
		}
	}
	if jsonMode {
		json.NewEncoder(os.Stdout).Encode(r)
	} else if r.Error != nil {
		fmt.Fprintln(os.Stderr, r.Error.Code+": "+safeText(r.Error.Message))
		if r.Next != "" {
			fmt.Fprintln(os.Stderr, "Next:", r.Next)
		}
	} else {
		printValue(os.Stdout, r.Result, "")
		if r.Next != "" {
			fmt.Println("Next:", r.Next)
		}
	}
	if !r.OK {
		os.Exit(1)
	}
}
