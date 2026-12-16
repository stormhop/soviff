package cliruntime

import (
	"archive/tar"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"crypto/sha512"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"
)

const maxDownload = 1 << 30

type transfer struct {
	writer   io.Writer
	received int64
	total    int64
	report   func(int64, int64)
}

func (t *transfer) Write(data []byte) (int, error) {
	n, err := t.writer.Write(data)
	t.received += int64(n)
	t.report(t.received, t.total)
	return n, err
}

func download(ctx context.Context, r release, target string, report func(int64, int64)) error {
	res, err := request(ctx, r.url)
	if err != nil && r.fallback != "" && ctx.Err() == nil {
		res, err = request(ctx, r.fallback)
	}
	if err != nil {
		return err
	}
	defer res.Body.Close()
	size := r.size
	if size <= 0 {
		size = res.ContentLength
	}
	if size > maxDownload {
		return errors.New("Runtime download is too large")
	}
	file, err := os.OpenFile(target, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	digest := sha256.New()
	if r.sha512 {
		digest = sha512.New()
	}
	stream := transfer{writer: io.MultiWriter(file, digest), total: max(0, size), report: report}
	report(0, stream.total)
	n, copyErr := io.Copy(&stream, io.LimitReader(res.Body, maxDownload+1))
	if err := errors.Join(copyErr, file.Close()); err != nil {
		return err
	}
	if n > maxDownload || size > 0 && n != size {
		return errors.New("Runtime download size did not match the release")
	}
	if hex.EncodeToString(digest.Sum(nil)) != r.digest {
		return errors.New("Runtime download checksum did not match the release")
	}
	return nil
}

func unpack(ctx context.Context, source, dir string) error {
	file, err := os.Open(source)
	if err != nil {
		return err
	}
	defer file.Close()
	stream, err := gzip.NewReader(file)
	if err != nil {
		return err
	}
	defer stream.Close()
	reader := tar.NewReader(stream)
	var expanded int64
	for entries := 0; entries < 4096; entries++ {
		if err := ctx.Err(); err != nil {
			return err
		}
		entry, err := reader.Next()
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
		name := strings.TrimPrefix(entry.Name, "./")
		name = strings.TrimSuffix(name, "/")
		if (name == "" || name == ".") && entry.Typeflag == tar.TypeDir {
			continue
		}
		if !fs.ValidPath(name) || !filepath.IsLocal(name) || name == "." || strings.Contains(name, "\\") {
			return errors.New("Unsafe runtime archive path")
		}
		target := filepath.Join(dir, name)
		switch entry.Typeflag {
		case tar.TypeDir:
			if err := os.MkdirAll(target, 0700); err != nil {
				return err
			}
		case tar.TypeReg:
			if entry.Size < 0 || entry.Size > 2*maxDownload-expanded {
				return errors.New("Unpacked runtime is too large")
			}
			expanded += entry.Size
			if err := os.MkdirAll(filepath.Dir(target), 0700); err != nil {
				return err
			}
			mode := fs.FileMode(0600) | fs.FileMode(entry.Mode)&0100
			output, err := os.OpenFile(target, os.O_CREATE|os.O_EXCL|os.O_WRONLY, mode)
			if err != nil {
				return err
			}
			_, copyErr := io.Copy(output, contextReader{ctx, reader})
			if err := errors.Join(copyErr, output.Close()); err != nil {
				return err
			}
		default:
			return fmt.Errorf("Unsupported runtime archive entry %s", name)
		}
	}
	return errors.New("Runtime archive contains too many files")
}

type contextReader struct {
	ctx context.Context
	io.Reader
}

func (r contextReader) Read(data []byte) (int, error) {
	if err := r.ctx.Err(); err != nil {
		return 0, err
	}
	return r.Reader.Read(data)
}

func probe(ctx context.Context, kind, binary, version, dir string) error {
	if kind == "codex" {
		pkg := filepath.Dir(filepath.Dir(binary))
		helpers := []string{"bin/codex-exec-server", "bin/codex-code-mode-host", "codex-path/rg"}
		if runtime.GOOS == "windows" {
			helpers = []string{"bin/codex-exec-server.exe", "bin/codex-code-mode-host.exe", "codex-path/rg.exe", "codex-resources/codex-windows-sandbox-setup.exe"}
		}
		for _, helper := range helpers {
			info, err := os.Stat(filepath.Join(pkg, helper))
			if err != nil || !info.Mode().IsRegular() || runtime.GOOS != "windows" && info.Mode()&0100 == 0 {
				return fmt.Errorf("Codex package is missing executable %s", helper)
			}
		}
	}
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, binary, "--version")
	cmd.Dir = dir
	pkg := filepath.Dir(binary)
	if kind == "codex" {
		pkg = filepath.Dir(pkg)
	}
	path := filepath.Dir(binary) + string(os.PathListSeparator) + filepath.Join(pkg, "codex-path")
	if runtime.GOOS == "windows" {
		cmd.Env = []string{"HOME=" + dir, "USERPROFILE=" + dir, "APPDATA=" + filepath.Join(dir, "AppData", "Roaming"), "LOCALAPPDATA=" + filepath.Join(dir, "AppData", "Local"), "CODEX_HOME=" + dir, "CLAUDE_CONFIG_DIR=" + dir, "DISABLE_AUTOUPDATER=1", "AGY_CLI_DISABLE_AUTO_UPDATE=true", "PATH=" + path + string(os.PathListSeparator) + filepath.Join(os.Getenv("SystemRoot"), "System32")}
	} else {
		cmd.Env = []string{"HOME=" + dir, "CODEX_HOME=" + dir, "CLAUDE_CONFIG_DIR=" + dir, "DISABLE_AUTOUPDATER=1", "AGY_CLI_DISABLE_AUTO_UPDATE=true", "PATH=/usr/bin:/bin"}
	}
	out, err := cmd.Output()
	if err != nil {
		return fmt.Errorf("Could not run downloaded %s: %w", kind, err)
	}
	fields := strings.Fields(string(out))
	if len(fields) == 0 || fields[0] != version && (len(fields) < 2 || fields[1] != version) {
		return fmt.Errorf("Downloaded %s did not report version %s", kind, version)
	}
	return nil
}
