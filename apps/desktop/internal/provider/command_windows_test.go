//go:build windows

package provider

import (
	"context"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func init() {
	if os.Getenv("SOVIFF_COMMAND_HELPER") != "1" {
		return
	}
	input, _ := io.ReadAll(os.Stdin)
	_ = json.NewEncoder(os.Stdout).Encode(map[string]any{"args": os.Args[1:], "stdin": string(input)})
	if os.Getenv("SOVIFF_COMMAND_HELPER_EXIT") == "7" {
		os.Exit(7)
	}
	os.Exit(0)
}

func TestCommandWindowsNPMScriptKeepsArgumentAndStdinBoundaries(t *testing.T) {
	dir := t.TempDir()
	self, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	node := filepath.Join(dir, "node.exe")
	if err := copyTestExecutable(self, node); err != nil {
		t.Fatal(err)
	}
	shim := filepath.Join(dir, "codex.cmd")
	entrypoint := filepath.Join(dir, "node_modules", "@openai", "codex", "bin", "codex.js")
	if err := os.MkdirAll(filepath.Dir(entrypoint), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(entrypoint, []byte(""), 0600); err != nil {
		t.Fatal(err)
	}
	shimData := "@ECHO off\r\n:find_dp0\r\nset dp0=%~dp0\r\n:endLocal\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & \"%_prog%\" \"%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js\" %*\r\n"
	if err := os.WriteFile(shim, []byte(shimData), 0600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir)
	t.Setenv("SOVIFF_COMMAND_HELPER", "1")
	cmd := CommandContext(context.Background(), shim, "one value", "&", "%PATH%", "100%", "Русский")
	cmd.Stdin = strings.NewReader("protocol request\n")
	output, err := cmd.Output()
	if err != nil {
		t.Fatal(err)
	}
	var got struct {
		Args  []string `json:"args"`
		Stdin string   `json:"stdin"`
	}
	if err := json.Unmarshal(output, &got); err != nil {
		t.Fatal(err)
	}
	want := []string{entrypoint, "one value", "&", "%PATH%", "100%", "Русский"}
	if !reflect.DeepEqual(got.Args, want) || got.Stdin != "protocol request\n" {
		t.Fatalf("args=%q stdin=%q", got.Args, got.Stdin)
	}
}

func TestCommandWindowsUnsupportedShimFailsWithoutShellParsing(t *testing.T) {
	dir := t.TempDir()
	shim := filepath.Join(dir, "unsafe.cmd")
	if err := os.WriteFile(shim, []byte("@echo off\r\ncall %*\r\n"), 0600); err != nil {
		t.Fatal(err)
	}
	cmd := Command(shim, "& whoami")
	if cmd.Path != shim || cmd.Err == nil {
		t.Fatalf("unsupported shim command = %#v", cmd)
	}
	if _, err := cmd.Output(); err == nil {
		t.Fatal("unsupported command shim unexpectedly ran")
	}
}

func TestCommandWindowsExecutablePropagatesExitStatus(t *testing.T) {
	self, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("SOVIFF_COMMAND_HELPER", "1")
	t.Setenv("SOVIFF_COMMAND_HELPER_EXIT", "7")
	if err := Command(self, "unused").Run(); err == nil {
		t.Fatal("nonzero helper exit status was lost")
	}
}

func copyTestExecutable(source, target string) error {
	data, err := os.ReadFile(source)
	if err != nil {
		return err
	}
	return os.WriteFile(target, data, 0700)
}
