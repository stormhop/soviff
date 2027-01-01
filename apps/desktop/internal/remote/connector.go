package remote

import (
	"bufio"
	"context"
	"io"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

var quickURL = regexp.MustCompile(`(?:^|[[:space:]|])(https://[a-z0-9][a-z0-9-]{0,62}\.trycloudflare\.com)(?:[[:space:]|]|$)`)

func connectTunnel(ctx context.Context, path, addr string, origins chan<- string) error {
	self, err := os.Executable()
	if err != nil {
		return err
	}
	cmd := exec.Command(self, "--remote-connector", addr, path)
	cmd.Env = []string{"PATH=" + filepath.Dir(path)}
	for _, key := range []string{"TMPDIR", "TEMP", "TMP", "SystemRoot", "WINDIR", "SystemDrive"} {
		if value := os.Getenv(key); value != "" {
			cmd.Env = append(cmd.Env, key+"="+value)
		}
	}
	hideConsole(cmd)
	input, err := cmd.StdinPipe()
	if err != nil {
		return err
	}
	defer input.Close()
	output, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	defer output.Close()
	if err := cmd.Start(); err != nil {
		return err
	}
	cancel := context.AfterFunc(ctx, func() { input.Close() })
	defer cancel()
	limited := readOrigins(ctx, output, origins)
	input.Close()
	err = cmd.Wait()
	if limited {
		return errLimited
	}
	return err
}

func readOrigins(ctx context.Context, output io.Reader, origins chan<- string) bool {
	address, limited := "", false
	scan := bufio.NewScanner(output)
	for scan.Scan() {
		if matches := quickURL.FindStringSubmatch(scan.Text()); len(matches) > 0 {
			address = matches[1]
		}
		if address == "" && strings.Contains(scan.Text(), "failed with status 429") {
			limited = true
		}
		if address == "" || !strings.Contains(scan.Text(), "Registered tunnel connection") {
			continue
		}
		select {
		case origins <- address:
		case <-ctx.Done():
		}
	}
	return limited
}

func Connector(args []string) bool {
	if len(args) != 3 || args[0] != "--remote-connector" {
		return false
	}
	host, port, err := net.SplitHostPort(args[1])
	number, e := strconv.ParseUint(port, 10, 16)
	if err != nil || host != "127.0.0.1" || e != nil || number == 0 {
		return true
	}
	path := args[2]
	if !filepath.IsAbs(path) {
		return true
	}
	dir, err := os.MkdirTemp("", "soviff-connector-")
	if err != nil {
		return true
	}
	defer os.RemoveAll(dir)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go func() { io.Copy(io.Discard, os.Stdin); cancel() }()
	cmd := exec.CommandContext(ctx, path, "tunnel", "--no-autoupdate", "--protocol", "http2", "--metrics", "127.0.0.1:0", "--url", "http://"+args[1])
	cmd.Dir = dir
	cmd.Env = []string{"HOME=" + dir, "USERPROFILE=" + dir, "APPDATA=" + dir, "LOCALAPPDATA=" + dir, "XDG_CONFIG_HOME=" + dir, "PATH=" + filepath.Dir(path)}
	for _, entry := range os.Environ() {
		key, _, _ := strings.Cut(entry, "=")
		switch strings.ToUpper(key) {
		case "SYSTEMROOT", "WINDIR", "SYSTEMDRIVE", "TEMP", "TMP", "TMPDIR":
			cmd.Env = append(cmd.Env, entry)
		}
	}
	hideConsole(cmd)
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stdout
	cmd.WaitDelay = 2 * time.Second
	_ = cmd.Run()
	return true
}
