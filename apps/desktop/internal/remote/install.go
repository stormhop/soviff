package remote

import (
	"compress/gzip"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"aead.dev/minisign"
)

const (
	connectorVersion = "2026.12.2-1"
	connectorPrefix  = "soviff-connector-"
	maxArchiveSize   = 64 << 20
	maxConnectorSize = 160 << 20
	downloadTimeout  = 10 * time.Minute
)

var (
	errMissing   = errors.New("connector not found")
	errDownload  = errors.New("connector download failed")
	errSignature = errors.New("connector signature mismatch")
	errLimited   = errors.New("tunnel address limit reached")
)

type Source struct {
	Release   string
	PublicKey string
	Dir       string
	Client    *http.Client
	State     string
}

func connectorName() string {
	return connectorPrefix + connectorVersion + "-" + runtime.GOOS + "-" + runtime.GOARCH
}

func executable(name string) string {
	if runtime.GOOS == "windows" {
		return name + ".exe"
	}
	return name
}

func (s Source) path() string { return filepath.Join(s.Dir, executable(connectorName())) }

func (s Source) needsDownload() bool {
	if s.Release == "" {
		return false
	}
	info, err := os.Stat(s.path())
	return err != nil || !info.Mode().IsRegular()
}

func developmentConnector() (string, error) {
	if self, err := os.Executable(); err == nil {
		dir := filepath.Dir(self)
		for range 6 {
			candidate := filepath.Join(dir, "connector", executable("soviff-connector"))
			if info, err := os.Stat(candidate); err == nil && info.Mode().IsRegular() {
				return candidate, nil
			}
			dir = filepath.Dir(dir)
		}
	}
	for _, name := range []string{"soviff-connector", "cloudflared", "/opt/homebrew/bin/cloudflared", "/usr/local/bin/cloudflared"} {
		if path, err := exec.LookPath(name); err == nil && filepath.IsAbs(path) {
			return path, nil
		}
	}
	return "", errMissing
}

func (s Source) install(ctx context.Context, progress func(int)) (string, error) {
	if s.Release == "" {
		return developmentConnector()
	}
	if !s.needsDownload() {
		return s.path(), nil
	}
	ctx, cancel := context.WithTimeout(ctx, downloadTimeout)
	defer cancel()
	progress(0)
	if err := os.MkdirAll(s.Dir, 0700); err != nil {
		return "", fmt.Errorf("%w: %v", errDownload, err)
	}
	asset := connectorName() + ".gz"
	signature, err := s.signature(ctx, asset)
	if err != nil {
		return "", err
	}
	archive, err := os.CreateTemp(s.Dir, ".download-*")
	if err != nil {
		return "", fmt.Errorf("%w: %v", errDownload, err)
	}
	defer os.Remove(archive.Name())
	defer archive.Close()
	body, size, err := s.open(ctx, asset)
	if err != nil {
		return "", err
	}
	defer body.Close()
	var key minisign.PublicKey
	if err := key.UnmarshalText([]byte(strings.TrimSpace(s.PublicKey))); err != nil {
		return "", fmt.Errorf("%w: %v", errSignature, err)
	}
	signed := minisign.NewReader(io.LimitReader(body, maxArchiveSize+1))
	written, err := io.Copy(archive, &meter{Reader: signed, total: size, report: progress})
	if err != nil || written > maxArchiveSize {
		return "", fmt.Errorf("%w: %v", errDownload, err)
	}
	if !signed.Verify(key, signature) {
		return "", errSignature
	}
	if err := s.unpack(ctx, archive); err != nil {
		return "", fmt.Errorf("%w: %v", errDownload, err)
	}
	s.prune()
	return s.path(), nil
}

func (s Source) open(ctx context.Context, asset string) (io.ReadCloser, int64, error) {
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, s.Release+"/"+asset, nil)
	if err != nil {
		return nil, 0, fmt.Errorf("%w: %v", errDownload, err)
	}
	response, err := s.Client.Do(request)
	if err != nil {
		return nil, 0, fmt.Errorf("%w: %v", errDownload, err)
	}
	if response.StatusCode != http.StatusOK {
		response.Body.Close()
		return nil, 0, fmt.Errorf("%w: HTTP %d", errDownload, response.StatusCode)
	}
	return response.Body, response.ContentLength, nil
}

func (s Source) signature(ctx context.Context, asset string) ([]byte, error) {
	body, _, err := s.open(ctx, asset+".minisig")
	if err != nil {
		return nil, err
	}
	defer body.Close()
	data, err := io.ReadAll(io.LimitReader(body, 8192))
	if err != nil {
		return nil, fmt.Errorf("%w: %v", errDownload, err)
	}
	var signature minisign.Signature
	if signature.UnmarshalText(data) != nil || signature.TrustedComment != asset {
		return nil, errSignature
	}
	return data, nil
}

func (s Source) unpack(ctx context.Context, archive *os.File) error {
	if _, err := archive.Seek(0, io.SeekStart); err != nil {
		return err
	}
	unzip, err := gzip.NewReader(archive)
	if err != nil {
		return err
	}
	target, err := os.CreateTemp(s.Dir, ".connector-*")
	if err != nil {
		return err
	}
	defer os.Remove(target.Name())
	defer target.Close()
	written, err := io.Copy(target, io.LimitReader(unzip, maxConnectorSize+1))
	if err != nil {
		return err
	}
	if written > maxConnectorSize {
		return errors.New("connector is too large")
	}
	if err := target.Sync(); err != nil {
		return err
	}
	if err := target.Close(); err != nil {
		return err
	}
	if err := os.Chmod(target.Name(), 0700); err != nil {
		return err
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	return os.Rename(target.Name(), s.path())
}

func (s Source) prune() {
	entries, err := os.ReadDir(s.Dir)
	if err != nil {
		return
	}
	for _, entry := range entries {
		if entry.Type().IsRegular() && strings.HasPrefix(entry.Name(), connectorPrefix) && entry.Name() != filepath.Base(s.path()) {
			_ = os.Remove(filepath.Join(s.Dir, entry.Name()))
		}
	}
}

type meter struct {
	io.Reader
	total, done int64
	last        int
	report      func(int)
}

func (m *meter) Read(p []byte) (int, error) {
	n, err := m.Reader.Read(p)
	m.done += int64(n)
	if m.total > 0 {
		if percent := int(min(100, m.done*100/m.total)); percent != m.last {
			m.last = percent
			m.report(percent)
		}
	}
	return n, err
}
